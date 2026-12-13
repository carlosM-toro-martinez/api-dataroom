import type { IncomingMessage, Server } from "node:http";
import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";
import type { NextFunction, Request, Response } from "express";
import { getJwtSecret } from "../../config/auth.js";
import { logger } from "../../config/logger.js";
import { isAllowedOrigin } from "../../config/origins.js";
import { hasAnyPermission } from "../roles/roles.service.js";
import type { PermissionModule } from "../roles/permissions.catalog.js";

// ─── Avisos en tiempo real ───────────────────────────────────────────────────
// Por el WebSocket solo viaja la señal «algo cambió en este canal»: nunca datos. Cada pantalla vuelve a pedir
// lo suyo por la API normal, con sus permisos. Para sumar otro módulo basta agregar su canal aquí.
export const CHANNELS = {
  sondajes: ["sondajes", "geologiaSondajes", "avisosSondajes", "avanceSondajes"],
} satisfies Record<string, PermissionModule[]>;
export type Channel = keyof typeof CHANNELS;

export const REALTIME_PATH = "/api/realtime";
const AUTH_TIMEOUT_MS = 5_000;
const HEARTBEAT_MS = 30_000; // Cloudflare corta las conexiones que pasan 100 s en silencio.
const BATCH_MS = 500; // Una sincronización manda muchos cambios seguidos: se avisa una sola vez.

type Client = { socket: WebSocket; channels: Set<Channel>; alive: boolean; expiry?: NodeJS.Timeout };
const clients = new Set<Client>();
const pending = new Map<Channel, NodeJS.Timeout>();

export function publish(channel: Channel) {
  if (pending.has(channel)) return;
  pending.set(
    channel,
    setTimeout(() => {
      pending.delete(channel);
      const message = JSON.stringify({ type: "changed", channel });
      for (const client of clients) {
        if (client.channels.has(channel) && client.socket.readyState === WebSocket.OPEN) client.socket.send(message);
      }
    }, BATCH_MS),
  );
}

// Para montar en el router de un módulo: avisa cuando una petición que modifica datos termina bien.
export function publishChanges(channel: Channel) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      res.on("finish", () => {
        if (res.statusCode < 400) publish(channel);
      });
    }
    next();
  };
}

// El navegador no puede enviar cabeceras al abrir un WebSocket y el token no debe ir en la dirección
// (quedaría en los registros del proxy): se envía como primer mensaje.
async function authenticateClient(client: Client, raw: string) {
  try {
    const { type, token } = JSON.parse(raw) as { type?: string; token?: string };
    if (type !== "auth" || typeof token !== "string") return client.socket.close(4401, "auth");
    const user = jwt.verify(token, getJwtSecret()) as { id: number; role: string; exp?: number };
    if (user.role === "VISITANTE") return client.socket.close(4403, "forbidden");
    for (const [channel, modules] of Object.entries(CHANNELS) as Array<[Channel, PermissionModule[]]>) {
      if (await hasAnyPermission(user.role, modules, "read")) client.channels.add(channel);
    }
    if (client.socket.readyState !== WebSocket.OPEN) return;
    // Al vencer el token se corta; el navegador se reconecta con el token renovado.
    if (user.exp) client.expiry = setTimeout(() => client.socket.close(4401, "expired"), Math.max(0, user.exp * 1000 - Date.now()));
    client.socket.send(JSON.stringify({ type: "ready", channels: [...client.channels] }));
  } catch {
    client.socket.close(4401, "auth");
  }
}

export function startRealtime(server: Server) {
  const wss = new WebSocketServer({
    server,
    path: REALTIME_PATH,
    maxPayload: 8 * 1024,
    verifyClient: ({ origin }: { origin?: string; req: IncomingMessage }) => !origin || isAllowedOrigin(origin),
  });

  wss.on("connection", (socket) => {
    const client: Client = { socket, channels: new Set(), alive: true };
    clients.add(client);
    const authTimer = setTimeout(() => socket.close(4401, "auth timeout"), AUTH_TIMEOUT_MS);

    socket.once("message", (data) => {
      clearTimeout(authTimer);
      void authenticateClient(client, String(data));
    });
    socket.on("pong", () => (client.alive = true));
    socket.on("error", (error) => logger.warn({ err: error }, "Error en la conexión en tiempo real"));
    socket.on("close", () => {
      clearTimeout(authTimer);
      clearTimeout(client.expiry);
      clients.delete(client);
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      client.socket.ping();
    }
  }, HEARTBEAT_MS);
  wss.on("close", () => clearInterval(heartbeat));
  return wss;
}
