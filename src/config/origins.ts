// Solo los sitios de Minera Marte pueden usar la API desde un navegador. Se pueden sumar más con la variable
// CORS_ORIGINS (separados por coma). Las peticiones sin «Origin» (apps móviles, servidores, curl) no pasan por CORS.
const DEFAULT_ORIGINS = [
  "https://marte.encuentrass.lat",
  "https://minmartesrl.com",
  "https://www.minmartesrl.com",
  "https://exploracion.marte.encuentrass.lat",
];
const allowedOrigins = new Set(
  [...DEFAULT_ORIGINS, ...(process.env.CORS_ORIGINS ?? "").split(",")].map((origin) => origin.trim().replace(/\/+$/, "")).filter(Boolean),
);
const isLocalDev = (origin: string) => process.env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

export const isAllowedOrigin = (origin: string) => allowedOrigins.has(origin) || isLocalDev(origin);
