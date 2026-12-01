import type { DrillingGeologyReport, DrillingHole, DrillingShiftReport } from "@prisma/client";
import type { Observation } from "./drilling.geology.observations.js";

// Revisiones de perforación, mensuras y datos del pozo. Solo señalan: no cambian nada.

type Hole = DrillingHole & { shiftReports: DrillingShiftReport[]; geologyReports: DrillingGeologyReport[] };
type Found = Omit<Observation, "hole" | "holeId">;

const TOL = 0.05;
const AZ_JUMP = 15; // grados de diferencia entre una mensura y las demás del mismo pozo
const AZ_PLAN = 30; // grados de diferencia entre las mensuras y el azimut programado

const m = (v: number) => `${String(+v.toFixed(2)).replace(".", ",")} m`;
const deg = (v: number) => `${String(+v.toFixed(1)).replace(".", ",")}°`;
const dmy = (key: string) => key.split("-").reverse().join("/");
const dateKey = (d: Date) => d.toISOString().slice(0, 10);
// Las fechas de inicio y fin se registran con hora: se leen en hora de Bolivia (UTC-4). A las 00:00 UTC son una fecha sola.
const localKey = (d: Date) => dateKey(d.getUTCHours() === 0 && d.getUTCMinutes() === 0 ? d : new Date(d.getTime() - 4 * 3_600_000));
const shiftLabel = (r: DrillingShiftReport) => `${dmy(dateKey(r.date))} ${r.shift === "NIGHT" ? "noche" : "día"}`;
const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const num = (text: unknown) => {
  const match = String(text ?? "").replace(",", ".").match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
};
// Mediana circular: la lectura con menor distancia total a las demás.
const median = (values: number[]) => {
  const cost = (v: number) => values.reduce((sum, other) => sum + angle(v, other), 0);
  return values.reduce((best, v) => (cost(v) < cost(best) ? v : best), values[0]!);
};

function shiftChecks(hole: Hole): Found[] {
  const out: Found[] = [];
  const order = (r: DrillingShiftReport) => (r.shift === "NIGHT" ? 1 : 0);
  const rows = [...hole.shiftReports].sort((a, b) => a.date.getTime() - b.date.getTime() || order(a) - order(b));
  rows.forEach((r, index) => {
    const label = shiftLabel(r);
    const evidence = [{ label, value: `${m(r.fromDepth)} a ${m(r.toDepth)} · avance ${m(r.metersDrilled)}` }];
    const base = { category: "Perforación" as const, target: { tab: "drilling" as const, reportId: r.id } };
    if (r.toDepth < r.fromDepth - TOL) {
      out.push({ ...base, id: `${hole.code}:shift-inv:${r.id}`, severity: "error", title: `Parte del ${label}: la profundidad final es menor que la inicial`, detail: "El parte va hacia atrás.", suggestion: "Corrige 'Desde' y 'Hasta' del parte.", evidence });
    } else if (Math.abs(r.toDepth - r.fromDepth - r.metersDrilled) > TOL) {
      out.push({ ...base, id: `${hole.code}:shift-meters:${r.id}`, severity: "warning", title: `Parte del ${label}: el avance no coincide con 'Desde' y 'Hasta'`, detail: `De ${m(r.fromDepth)} a ${m(r.toDepth)} son ${m(r.toDepth - r.fromDepth)}, pero el parte dice ${m(r.metersDrilled)}.`, suggestion: "Corrige el parte, o justifica la diferencia.", evidence });
    }
    if (r.coreRecovery != null && r.metersDrilled < TOL && r.coreRecovery > TOL) {
      out.push({ ...base, id: `${hole.code}:shift-recovery:${r.id}`, severity: "info", title: `Parte del ${label}: hay recuperación sin avance`, detail: `Anota recuperación ${String(r.coreRecovery).replace(".", ",")} con avance ${m(r.metersDrilled)}.`, suggestion: "Revisa la recuperación, o explica de dónde viene.", evidence });
    }
    const prev = rows[index - 1];
    if (prev && Math.abs(r.fromDepth - prev.toDepth) > TOL) {
      out.push({
        ...base,
        id: `${hole.code}:shift-order:${r.id}`,
        severity: "warning",
        title: `Parte del ${label}: empieza en ${m(r.fromDepth)} y el anterior terminó en ${m(prev.toDepth)}`,
        detail: "Los metros de un parte deben continuar donde terminó el anterior. Puede faltar un parte, o haber fechas o profundidades cambiadas.",
        suggestion: "Revisa las fechas y las profundidades de ambos partes.",
        evidence: [{ label: shiftLabel(prev), value: `${m(prev.fromDepth)} a ${m(prev.toDepth)}` }, ...evidence],
      });
    }
  });
  return out;
}

type Reading = { day: string; value: number; source: "parte" | "reporte geológico"; reportId: string };

// Las mensuras se escriben como texto en las observaciones ("Azimut: 353.8").
function surveyChecks(hole: Hole): Found[] {
  const readings = new Map<string, Reading>();
  const read = (text: string | null, date: Date, source: Reading["source"], reportId: string) => {
    for (const match of String(text ?? "").matchAll(/a[zs]imuth?\s*:?\s*(\d+(?:[.,]\d+)?)/gi)) {
      const value = Number(match[1]!.replace(",", "."));
      if (value > 360) continue;
      const key = `${dateKey(date)}:${value}`;
      if (!readings.has(key)) readings.set(key, { day: dateKey(date), value, source, reportId });
    }
  };
  for (const r of hole.shiftReports) read(r.observations, r.date, "parte", r.id);
  for (const g of hole.geologyReports) read(g.operationalNotes, g.date, "reporte geológico", g.id);
  const all = [...readings.values()].sort((a, b) => a.day.localeCompare(b.day) || a.value - b.value);
  if (!all.length) return [];
  const mid = median(all.map((r) => r.value));
  const out: Found[] = [];
  if (all.length >= 3) {
    for (const r of all.filter((x) => angle(x.value, mid) > AZ_JUMP)) {
      out.push({
        id: `${hole.code}:survey-jump:${r.day}:${r.value}`,
        severity: "warning",
        category: "Mensuras",
        title: `Mensura del ${dmy(r.day)}: azimut ${deg(r.value)}, lejos del resto (${deg(mid)})`,
        detail: `La mensura anotada en el ${r.source} difiere ${deg(angle(r.value, mid))} de las demás del pozo. Puede ser una lectura afectada o mal escrita.`,
        suggestion: "Confirma la lectura. Si es correcta, justifícalo.",
        evidence: all.map((x) => ({ label: dmy(x.day), value: `${deg(x.value)} (${x.source})` })),
        target: { tab: r.source === "parte" ? "drilling" : "reports", reportId: r.reportId },
      });
    }
  }
  if (hole.plannedAzimuth != null && angle(mid, hole.plannedAzimuth) > AZ_PLAN) {
    out.push({
      id: `${hole.code}:survey-plan`,
      severity: "warning",
      category: "Mensuras",
      title: `Las mensuras marcan ${deg(mid)} y el pozo está programado a ${deg(hole.plannedAzimuth)}`,
      detail: `Hay ${deg(angle(mid, hole.plannedAzimuth))} de diferencia entre el rumbo medido y el programado.`,
      suggestion: "Si el pozo se reorientó, justifícalo. Si el programado está mal, corrígelo indicando el motivo.",
      evidence: all.map((x) => ({ label: dmy(x.day), value: deg(x.value) })),
      target: { tab: "hole" },
    });
  }
  return out;
}

// Encabezado de los reportes geológicos frente a lo programado en el pozo: una sola observación por pozo.
function headerChecks(hole: Hole): Found[] {
  const fields: Array<[string, (g: DrillingGeologyReport) => number | null, number | null, number]> = [
    ["Este", (g) => g.plannedEast, hole.plannedEast, 2],
    ["Norte", (g) => g.plannedNorth, hole.plannedNorth, 2],
    ["Cota", (g) => g.plannedElevation, hole.plannedElevation, 2],
    ["Azimut", (g) => num(g.azimuth), hole.plannedAzimuth, 2],
    // El signo de la inclinación se escribe de las dos formas (50 y -50).
    ["Inclinación", (g) => { const v = num(g.dip); return v == null ? null : Math.abs(v); }, hole.plannedDip == null ? null : Math.abs(hole.plannedDip), 2],
    ["Profundidad programada", (g) => num(g.programmedDepth), hole.plannedDepth, 0.5],
  ];
  const evidence: Observation["evidence"] = [];
  const names: string[] = [];
  for (const [label, get, planned, tolerance] of fields) {
    if (planned == null) continue;
    const different = new Map<number, number>();
    for (const g of hole.geologyReports) {
      const value = get(g);
      if (value != null && Math.abs(value - planned) > tolerance) different.set(value, (different.get(value) ?? 0) + 1);
    }
    if (different.size) names.push(label.toLowerCase());
    for (const [value, count] of different) evidence.push({ label, value: `reportes: ${String(value).replace(".", ",")} (${count}) · pozo: ${String(+planned.toFixed(2)).replace(".", ",")}` });
  }
  if (!evidence.length) return [];
  return [{
    id: `${hole.code}:hole-header`,
    severity: "warning",
    category: "Pozo",
    title: `Los reportes geológicos no coinciden con lo programado en: ${names.join(", ")}`,
    detail: "El encabezado de los reportes diarios tiene datos distintos a los del pozo.",
    suggestion: "Si el pozo se movió o cambió, justifícalo. Si hay un error, corrige el reporte o el pozo indicando el motivo.",
    evidence,
    target: { tab: "reports", reportId: hole.geologyReports[0]!.id },
  }];
}

function progressChecks(hole: Hole): Found[] {
  if (!hole.shiftReports.length || !hole.geologyReports.length) return [];
  const drilled = Math.max(...hole.shiftReports.map((r) => r.toDepth));
  const reported = Math.max(...hole.geologyReports.map((r) => r.toDepth));
  if (Math.abs(drilled - reported) <= 0.5) return [];
  const behind = drilled > reported;
  return [{
    id: `${hole.code}:hole-progress`,
    severity: behind ? "info" : "warning",
    category: behind ? "Reportes" : "Perforación",
    title: behind ? `La geología va en ${m(reported)} y la perforación en ${m(drilled)}` : `La geología llega a ${m(reported)} y los partes solo a ${m(drilled)}`,
    detail: behind ? `Faltan ${m(drilled - reported)} por reportar en geología.` : `Faltan partes de perforación por ${m(reported - drilled)}, o hay profundidades mal escritas.`,
    suggestion: behind ? "Carga los reportes geológicos pendientes." : "Carga los partes que faltan o corrige las profundidades.",
    evidence: [{ label: "Perforación", value: m(drilled) }, { label: "Geología", value: m(reported) }],
    target: { tab: behind ? "reports" : "drilling" },
  }];
}

function dateChecks(hole: Hole): Found[] {
  const days = hole.shiftReports.map((r) => dateKey(r.date)).sort();
  const first = days[0];
  const last = days[days.length - 1];
  const start = hole.startedAt ? localKey(hole.startedAt) : null;
  const finish = hole.finishedAt ? localKey(hole.finishedAt) : null;
  const evidence: Observation["evidence"] = [];
  if (first && hole.status === "PLANNED") evidence.push({ label: "Estado", value: `Proyectado, pero tiene ${days.length} parte(s)` });
  if (!first && start && hole.status === "PLANNED") evidence.push({ label: "Inicio", value: `${dmy(start)}, pero está Proyectado y sin partes` });
  if (first && start && start !== first) evidence.push({ label: "Inicio", value: `pozo ${dmy(start)} · primer parte ${dmy(first)}` });
  if (last && finish && finish !== last) evidence.push({ label: "Fin", value: `pozo ${dmy(finish)} · último parte ${dmy(last)}` });
  if (!evidence.length) return [];
  return [{
    id: `${hole.code}:hole-dates`,
    severity: "info",
    category: "Pozo",
    title: "Las fechas o el estado del pozo no coinciden con sus partes",
    detail: "Las fechas de inicio y fin se llenan al cambiar el estado, que puede hacerse días después del trabajo.",
    suggestion: "Corrige la fecha en el pozo indicando el motivo, o justifícalo.",
    evidence,
    target: { tab: "hole" },
  }];
}

export function drillingChecks(hole: Hole): Found[] {
  return [...shiftChecks(hole), ...surveyChecks(hole), ...headerChecks(hole), ...progressChecks(hole), ...dateChecks(hole)];
}

// El mismo código de litología escrito de dos formas («ob» y «Ob»). Se compara contra la forma más usada.
export function lithologyVariants(holes: Array<{ id: string; code: string; logIntervals: Array<{ lithology: string | null }> }>): Observation[] {
  const normal = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");
  const uses = new Map<string, Map<string, number>>();
  for (const hole of holes) {
    for (const row of hole.logIntervals) {
      const code = row.lithology?.trim();
      if (!code) continue;
      const forms = uses.get(normal(code)) ?? new Map<string, number>();
      forms.set(code, (forms.get(code) ?? 0) + 1);
      uses.set(normal(code), forms);
    }
  }
  const out: Observation[] = [];
  for (const hole of holes) {
    const found = new Map<string, { usual: string; count: number }>();
    for (const row of hole.logIntervals) {
      const code = row.lithology?.trim();
      if (!code) continue;
      const usual = [...uses.get(normal(code))!].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
      if (usual !== code) found.set(code, { usual, count: (found.get(code)?.count ?? 0) + 1 });
    }
    if (!found.size) continue;
    out.push({
      id: `${hole.code}:log-lith-variant`,
      hole: hole.code,
      holeId: hole.id,
      severity: "info",
      category: "Logueo",
      title: `Litologías escritas de otra forma: ${[...found].map(([code, f]) => `${code} (lo usual es ${f.usual})`).join(", ")}`,
      detail: "El mismo código aparece escrito de distintas maneras, y se contaría como litologías diferentes.",
      suggestion: "Unifica la escritura en el logueo, o justifica si son códigos distintos.",
      evidence: [...found].map(([code, f]) => ({ label: code, value: `${f.count} tramo(s) · usual: ${f.usual}` })),
      target: { tab: "log" },
    });
  }
  return out;
}
