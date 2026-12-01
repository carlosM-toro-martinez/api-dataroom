import type { DrillingHole, DrillingNoteCategory } from "@prisma/client";

// Datos del pozo que no se cambian sin decir por qué. El nombre y lo programado se protegen siempre que ya
// tengan valor; los datos de ejecución se pueden llenar la primera vez, pero no modificar sin motivo.
type Kind = "text" | "number" | "date";
const PROTECTED: Array<{ field: keyof DrillingHole; label: string; kind: Kind; category: DrillingNoteCategory }> = [
  { field: "code", label: "Nombre del pozo", kind: "text", category: "OTHER" },
  { field: "plannedEast", label: "Este programado", kind: "number", category: "LOCATION" },
  { field: "plannedNorth", label: "Norte programado", kind: "number", category: "LOCATION" },
  { field: "plannedElevation", label: "Cota programada", kind: "number", category: "LOCATION" },
  { field: "plannedAzimuth", label: "Azimut programado", kind: "number", category: "TRAJECTORY" },
  { field: "plannedDip", label: "Inclinación programada", kind: "number", category: "TRAJECTORY" },
  { field: "plannedDepth", label: "Profundidad programada", kind: "number", category: "DEPTH" },
  { field: "east", label: "Este real", kind: "number", category: "LOCATION" },
  { field: "north", label: "Norte real", kind: "number", category: "LOCATION" },
  { field: "elevation", label: "Cota real", kind: "number", category: "LOCATION" },
  { field: "azimuth", label: "Azimut real", kind: "number", category: "TRAJECTORY" },
  { field: "dip", label: "Inclinación real", kind: "number", category: "TRAJECTORY" },
  { field: "finalDepth", label: "Profundidad final", kind: "number", category: "DEPTH" },
  { field: "startedAt", label: "Fecha de inicio", kind: "date", category: "SCHEDULE" },
  { field: "finishedAt", label: "Fecha de fin", kind: "date", category: "SCHEDULE" },
];

export type HoleChange = { label: string; before: string; after: string; category: DrillingNoteCategory };

// Las fechas se comparan por día: el formulario no conserva la hora.
function show(value: unknown, kind: Kind) {
  if (value === null || value === undefined || value === "") return "";
  if (kind === "date") return new Date(value as string | Date).toISOString().slice(0, 10);
  return String(value).trim();
}

export function protectedChanges(current: DrillingHole, data: Record<string, unknown>): HoleChange[] {
  return PROTECTED.flatMap(({ field, label, kind, category }) => {
    if (data[field] === undefined) return [];
    const before = show(current[field], kind);
    const after = show(data[field], kind);
    if (before === "" || before === after) return [];
    return [{ label, before, after: after || "(vacío)", category }];
  });
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function changeNote(changes: HoleChange[], reason: string, decidedBy: unknown) {
  const categories = new Set(changes.map((change) => change.category));
  return {
    date: new Date(),
    category: categories.size === 1 ? changes[0]!.category : ("OTHER" as DrillingNoteCategory),
    title: cut(`Cambio de ${changes.map((change) => change.label.toLowerCase()).join(", ")}`, 160),
    change: changes.map((change) => `${change.label}: ${change.before} → ${change.after}`).join("\n"),
    reason,
    previousValue: cut(changes.map((change) => change.before).join(" · "), 200),
    newValue: cut(changes.map((change) => change.after).join(" · "), 200),
    decidedBy: typeof decidedBy === "string" && decidedBy ? decidedBy : null,
    automatic: true,
  };
}
