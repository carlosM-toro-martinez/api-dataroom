import { prisma } from "../../config/prisma.js";

// ─── Avance de perforación y de logueo ───────────────────────────────────────
// Son dos conteos distintos. Perforado: la mayor profundidad de los partes diarios (o de geología, si falta algún parte).
// Logueado: hasta dónde llegan los tramos del logueo (no detecta huecos en medio del pozo).
export async function getDrillingProgress() {
  const [holes, shifts, geology, logs] = await Promise.all([
    prisma.drillingHole.findMany({ select: { id: true, code: true, status: true } }),
    prisma.drillingShiftReport.groupBy({ by: ["holeId"], _max: { toDepth: true } }),
    prisma.drillingGeologyReport.groupBy({ by: ["holeId"], _max: { toDepth: true } }),
    prisma.drillingLogInterval.groupBy({ by: ["holeId"], _max: { toDepth: true, createdAt: true } }),
  ]);
  const shiftBy = new Map(shifts.map((row) => [row.holeId, row._max.toDepth ?? 0]));
  const geologyBy = new Map(geology.map((row) => [row.holeId, row._max.toDepth ?? 0]));
  const logBy = new Map(logs.map((row) => [row.holeId, row._max]));
  const round = (value: number) => Math.round(value * 10) / 10;

  return holes.flatMap((hole) => {
    const geologyDepth = round(geologyBy.get(hole.id) ?? 0);
    const drilled = round(Math.max(shiftBy.get(hole.id) ?? 0, geologyDepth));
    const logged = round(logBy.get(hole.id)?.toDepth ?? 0);
    if (drilled === 0 && logged === 0) return [];
    return [{ holeId: hole.id, code: hole.code, status: hole.status, drilled, logged, geologyDepth, lastLoggedAt: logBy.get(hole.id)?.createdAt ?? null }];
  });
}
