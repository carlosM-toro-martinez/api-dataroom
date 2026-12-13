import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";

// ─── Avisos de Sondajes ──────────────────────────────────────────────────────
// Salen de la bitácora de auditoría (que ya registra cada cambio con su autor), así que no necesitan tabla propia.
const DAYS = 7;
const MERGE_MS = 10 * 60 * 1000;
const MAX_ITEMS = 50;

export const ACTIVITY_TABLES = [
  "DrillingShiftReport",
  "DrillingGeologyReport",
  "DrillingLogInterval",
  "DrillingPhoto",
  "DrillingCoreBox",
  "DrillingSurvey",
  "DrillingRun",
  "DrillingSample",
  "DrillingHole",
  "DrillingHoleNote",
  "DrillingSampleResult",
  "DrillingSampleDispatch",
  "DrillingCampaign",
  "DrillingPersonnel",
  "DrillingRig",
  "DrillingContractor",
  "DrillingLaboratory",
] as const;
// Tablas cuyos registros pertenecen a un pozo.
const HOLE_RECORDS = new Set<ActivityTable>(["DrillingShiftReport", "DrillingGeologyReport", "DrillingLogInterval", "DrillingPhoto", "DrillingCoreBox", "DrillingSurvey", "DrillingRun", "DrillingSample", "DrillingHoleNote"]);
export type ActivityTable = (typeof ACTIVITY_TABLES)[number];

// Los cambios de una petición sobre una tabla y un pozo.
export type ActivityChange = {
  table: ActivityTable;
  holeId: string | null; // null: programas, personal, equipos, laboratorios y despachos
  label: string | null;
  actorId: number | null;
  actorName: string | null;
  at: Date;
  seq: number;
  inserted: number;
  updated: number;
  deleted: number;
  depthBefore: number | null;
  depthAfter: number | null;
};

// Une los cambios seguidos de la misma persona sobre lo mismo (p. ej. 30 fotos subidas una por una).
export function mergeActivity(changes: ActivityChange[]): ActivityChange[] {
  const ordered = [...changes].sort((a, b) => a.seq - b.seq);
  const open = new Map<string, ActivityChange>();
  const result: ActivityChange[] = [];
  for (const change of ordered) {
    const key = `${change.table}|${change.holeId ?? change.label}|${change.actorId ?? ""}`;
    const last = open.get(key);
    if (!last || change.at.getTime() - last.at.getTime() > MERGE_MS) {
      const item = { ...change };
      open.set(key, item);
      result.push(item);
      continue;
    }
    // El logueo se guarda reescribiendo todos sus tramos: cuenta cómo estaba antes y cómo quedó, no la suma.
    if (change.table === "DrillingLogInterval") {
      last.inserted = change.inserted;
      last.depthAfter = change.depthAfter;
    } else {
      last.inserted += change.inserted;
      last.updated += change.updated;
      last.deleted += change.deleted;
      last.depthAfter = Math.max(last.depthAfter ?? 0, change.depthAfter ?? 0) || null;
    }
    last.at = change.at;
    last.seq = change.seq;
  }
  return result.sort((a, b) => b.seq - a.seq);
}

type Row = {
  table_name: ActivityTable;
  hole_id: string | null;
  record_id: string | null;
  label: string | null;
  actor_id: number | null;
  actor_name: string | null;
  at: Date;
  seq: bigint;
  inserted: number;
  updated: number;
  deleted: number;
  depth_before: number | null;
  depth_after: number | null;
};

// En una actualización la bitácora guarda solo lo que cambió: el pozo se busca en el registro actual.
async function holesOfRecords(rows: Row[]) {
  const holeByRecord = new Map<string, string>();
  const missing = new Map<ActivityTable, string[]>();
  for (const row of rows) {
    if (row.hole_id || !row.record_id) continue;
    if (row.table_name === "DrillingHole") holeByRecord.set(row.record_id, row.record_id);
    else if (HOLE_RECORDS.has(row.table_name)) missing.set(row.table_name, [...(missing.get(row.table_name) ?? []), row.record_id]);
  }
  for (const [table, ids] of missing) {
    const delegate = (prisma as any)[table.charAt(0).toLowerCase() + table.slice(1)];
    const found: Array<{ id: string; holeId: string }> = await delegate.findMany({ where: { id: { in: ids } }, select: { id: true, holeId: true } });
    for (const record of found) holeByRecord.set(record.id, record.holeId);
  }
  return holeByRecord;
}

export async function getDrillingActivity() {
  // Una fila por petición, tabla y pozo. Las notas automáticas acompañan a un cambio del pozo que ya se avisa.
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT table_name,
           COALESCE(new_data->>'holeId', old_data->>'holeId') AS hole_id,
           CASE WHEN action = 'UPDATE' THEN record_id END AS record_id,
           actor_id, max(actor_name) AS actor_name, max(record_label) AS label, max(at) AS at, max(seq) AS seq,
           (count(*) FILTER (WHERE action = 'INSERT'))::int AS inserted,
           (count(*) FILTER (WHERE action = 'UPDATE'))::int AS updated,
           (count(*) FILTER (WHERE action = 'DELETE'))::int AS deleted,
           max((old_data->>'toDepth')::float8) AS depth_before,
           max((new_data->>'toDepth')::float8) AS depth_after
    FROM audit_log
    WHERE at > now() - make_interval(days => ${DAYS}::int)
      AND source = 'api'
      AND action IN ('INSERT', 'UPDATE', 'DELETE')
      AND table_name IN (${Prisma.join([...ACTIVITY_TABLES])})
      AND NOT (table_name = 'DrillingHoleNote' AND COALESCE(new_data->>'automatic', 'false') = 'true')
    GROUP BY COALESCE(request_id, txid::text), table_name, 2, 3, actor_id
    ORDER BY max(seq) DESC
    LIMIT 1000`;

  const holeByRecord = await holesOfRecords(rows);
  const changes = rows.flatMap<ActivityChange>((row) => {
    const holeId = row.hole_id ?? (row.record_id ? holeByRecord.get(row.record_id) : undefined) ?? null;
    if (!holeId && (HOLE_RECORDS.has(row.table_name) || row.table_name === "DrillingHole")) return [];
    return [{
      table: row.table_name,
      holeId,
      label: row.label,
      actorId: row.actor_id,
      actorName: row.actor_name,
      at: row.at,
      seq: Number(row.seq),
      inserted: row.inserted,
      updated: row.updated,
      deleted: row.deleted,
      depthBefore: row.depth_before,
      depthAfter: row.depth_after,
    }];
  });

  const items = mergeActivity(changes).slice(0, MAX_ITEMS);
  const holeIds = items.flatMap((item) => (item.holeId ? [item.holeId] : []));
  const holes = await prisma.drillingHole.findMany({ where: { id: { in: [...new Set(holeIds)] } }, select: { id: true, code: true } });
  const codeById = new Map(holes.map((hole) => [hole.id, hole.code]));
  // Un pozo eliminado ya no existe: se muestra el nombre que quedó en la bitácora.
  return items.map((item) => ({ ...item, holeCode: item.holeId ? (codeById.get(item.holeId) ?? item.label ?? "Pozo") : null }));
}
