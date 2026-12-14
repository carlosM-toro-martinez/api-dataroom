import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";

// ─── Avance de perforación y de logueo ───────────────────────────────────────
// Perforado: lo que anotó a mano quien lleva el control; si no anotó, la mayor profundidad de los partes.
// Contra eso se comparan los partes de perforación, el reporte geológico y el logueo.
const round = (value: number) => Math.round(value * 10) / 10;

export async function getDrillingProgress() {
  const [holes, shifts, geology, logs] = await Promise.all([
    prisma.drillingHole.findMany({ select: { id: true, code: true, status: true, realDepth: true, realDepthAt: true, realDepthById: true }, orderBy: { code: "asc" } }),
    prisma.drillingShiftReport.groupBy({ by: ["holeId"], _max: { toDepth: true } }),
    prisma.drillingGeologyReport.groupBy({ by: ["holeId"], _max: { toDepth: true } }),
    prisma.drillingLogInterval.groupBy({ by: ["holeId"], _max: { toDepth: true, createdAt: true } }),
  ]);
  const authorIds = [...new Set(holes.flatMap((hole) => (hole.realDepthById ? [hole.realDepthById] : [])))];
  const authors = await prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, nombre: true } });
  const authorBy = new Map(authors.map((user) => [user.id, user.nombre]));
  const shiftBy = new Map(shifts.map((row) => [row.holeId, row._max.toDepth ?? 0]));
  const geologyBy = new Map(geology.map((row) => [row.holeId, row._max.toDepth ?? 0]));
  const logBy = new Map(logs.map((row) => [row.holeId, row._max]));

  return holes.flatMap((hole) => {
    const shiftDepth = round(shiftBy.get(hole.id) ?? 0);
    const geologyDepth = round(geologyBy.get(hole.id) ?? 0);
    const drilled = round(Math.max(hole.realDepth ?? 0, shiftDepth, geologyDepth));
    const logged = round(logBy.get(hole.id)?.toDepth ?? 0);
    // Los pozos abiertos salen aunque estén en cero, para poder anotarles metros.
    const open = hole.status !== "COMPLETED" && hole.status !== "ABANDONED";
    if (!open && drilled === 0 && logged === 0) return [];
    return [{
      holeId: hole.id,
      code: hole.code,
      status: hole.status,
      drilled,
      realDepth: hole.realDepth,
      realDepthAt: hole.realDepthAt,
      realDepthBy: hole.realDepthById ? authorBy.get(hole.realDepthById) ?? null : null,
      shiftDepth,
      geologyDepth,
      logged,
      lastLoggedAt: logBy.get(hole.id)?.createdAt ?? null,
    }];
  });
}

// Anota (o quita, con null) los metros reales. No puede quedar por debajo de lo que ya dicen los partes.
export async function setRealDepth(holeId: string, depth: number | null, userId: number | undefined) {
  const hole = await prisma.drillingHole.findUnique({ where: { id: holeId }, select: { id: true } });
  if (!hole) throw new HttpError("Pozo no encontrado", 404);
  if (depth !== null) {
    const [shift, geology] = await Promise.all([
      prisma.drillingShiftReport.aggregate({ where: { holeId }, _max: { toDepth: true } }),
      prisma.drillingGeologyReport.aggregate({ where: { holeId }, _max: { toDepth: true } }),
    ]);
    const reported = round(Math.max(shift._max.toDepth ?? 0, geology._max.toDepth ?? 0));
    if (depth < reported) {
      throw new HttpError(`Los partes ya llegan a ${reported} m. Si ese número está mal, corrija el parte.`, 400);
    }
  }
  return prisma.drillingHole.update({
    where: { id: holeId },
    data: { realDepth: depth, realDepthAt: depth === null ? null : new Date(), realDepthById: depth === null ? null : userId ?? null },
    select: { id: true, realDepth: true },
  });
}
