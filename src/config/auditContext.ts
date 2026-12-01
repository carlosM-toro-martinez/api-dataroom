import { AsyncLocalStorage } from "node:async_hooks";

// Quién está haciendo la petición actual. Se llena al empezar cada petición (middleware) y la API se lo
// comunica a la base de datos en cada escritura para que la bitácora sepa quién fue.
export type AuditContext = {
  requestId: string;
  ip?: string | undefined;
  userAgent?: string | undefined;
  route?: string | undefined;
  actorId?: number | null;
  actorRole?: string | null;
  // "api" = petición de un usuario; "system" = tareas internas de la API (arranque, semillas).
  source: "api" | "system";
};

export const auditStorage = new AsyncLocalStorage<AuditContext>();
// true mientras corre el cuerpo de una transacción interactiva (ya tiene su propia sesión de auditoría).
export const transactionStorage = new AsyncLocalStorage<boolean>();

export const currentAuditContext = () => auditStorage.getStore();

// Los lectores de formularios con archivos (multer) llaman a `next` desde los eventos del flujo, donde ya se
// perdió el contexto: la escritura quedaba sin autor. Esto lo captura antes y lo restaura después.
export function keepAuditContext<Req, Res>(middleware: (req: Req, res: Res, next: (error?: unknown) => void) => unknown) {
  return (req: Req, res: Res, next: (error?: unknown) => void) => {
    const context = auditStorage.getStore();
    middleware(req, res, (error?: unknown) => (context ? auditStorage.run(context, () => next(error)) : next(error)));
  };
}

export function setAuditActor(id: number | null | undefined, role?: string | null) {
  const context = auditStorage.getStore();
  if (!context) return;
  context.actorId = id ?? null;
  context.actorRole = role ?? null;
}
