import { prisma } from "../../config/prisma.js";

// ─── Gráficas, mapa y exportación (beta) ─────────────────────────────────────
// Solo lectura. Los valores salen tal como se registraron; la revisión y los archivos se arman en la web.

export async function getDrillingAnalysis() {
  const [holes, reports, surveys, intervals, shifts] = await Promise.all([
    prisma.drillingHole.findMany({ orderBy: { code: "asc" } }),
    // Ubicación real: la del reporte geológico más reciente que la tenga.
    prisma.drillingGeologyReport.findMany({
      where: { executedEast: { not: null }, executedNorth: { not: null } },
      orderBy: { date: "asc" },
      select: { holeId: true, executedEast: true, executedNorth: true, executedElevation: true },
    }),
    prisma.drillingSurvey.findMany({ orderBy: [{ holeId: "asc" }, { depth: "asc" }] }),
    prisma.drillingLogInterval.findMany({
      orderBy: [{ holeId: "asc" }, { fromDepth: "asc" }, { toDepth: "asc" }],
      select: { holeId: true, fromDepth: true, toDepth: true, lithology: true, alteration1: true, alteration1Int: true, alteration2: true, alteration2Int: true, minerals: true },
    }),
    prisma.drillingShiftReport.groupBy({ by: ["holeId"], _max: { toDepth: true } }),
  ]);
  const executed = new Map(reports.map((report) => [report.holeId, report]));
  const drilled = new Map(shifts.map((row) => [row.holeId, row._max.toDepth ?? 0]));

  return {
    holes: holes.map((hole) => {
      const report = executed.get(hole.id);
      const source = report ? "reporte" : hole.east != null && hole.north != null ? "pozo" : hole.plannedEast != null && hole.plannedNorth != null ? "programada" : null;
      return {
        id: hole.id,
        code: hole.code,
        status: hole.status,
        collarSource: source,
        east: report?.executedEast ?? hole.east ?? hole.plannedEast,
        north: report?.executedNorth ?? hole.north ?? hole.plannedNorth,
        elevation: report?.executedElevation ?? hole.elevation ?? hole.plannedElevation,
        azimuth: hole.azimuth ?? hole.plannedAzimuth,
        dip: hole.dip ?? hole.plannedDip,
        plannedEast: hole.plannedEast,
        plannedNorth: hole.plannedNorth,
        plannedDepth: hole.plannedDepth,
        drilledDepth: drilled.get(hole.id) ?? 0,
      };
    }),
    surveys: surveys.map(({ holeId, depth, azimuth, dip }) => ({ holeId, depth, azimuth, dip })),
    intervals,
  };
}

// Perforaciones anteriores (Data Room) con sus análisis de laboratorio. Oro y plata en g/t; cobre en %.
export async function getHistoricDrilling() {
  return prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT d.id::text AS id, d.name AS code, d.east::float8 AS east, d.north::float8 AS north, d.depth::float8 AS depth,
           d.azimuth::float8 AS azimuth, d.dip::float8 AS dip,
           COALESCE(sum(i."toDepth" - i."fromDepth"), 0)::float8 AS assayed,
           COALESCE(sum(i."toDepth" - i."fromDepth") FILTER (WHERE a.au >= 0.5), 0)::float8 AS "auMeters",
           COALESCE(sum(i."toDepth" - i."fromDepth") FILTER (WHERE a.ag >= 50), 0)::float8 AS "agMeters",
           COALESCE(sum(i."toDepth" - i."fromDepth") FILTER (WHERE a.cu >= 0.5), 0)::float8 AS "cuMeters",
           max(a.au)::float8 AS "auMax", max(a.ag)::float8 AS "agMax", max(a.cu)::float8 AS "cuMax"
    FROM "DrillHole" d
    LEFT JOIN "Interval" i ON i."drillHoleId" = d.id
    LEFT JOIN "Assay" a ON a."intervalId" = i.id
    GROUP BY d.id
    ORDER BY d.name`;
}
