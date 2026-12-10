import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { HttpError } from "../../errors/http.error.js";
import { normalizeNameToken } from "./sampleName.js";

// Un teléfono sin internet puede registrar una muestra en una labor que aún no existe en el sistema. En vez de
// obligar al teléfono a adivinar IDs, envía los NOMBRES (área, nivel, labor) y el servidor los busca; lo que no
// existe lo crea, en la misma petición, con el mismo usuario. Si algo falla, el error es el real del servidor.
export type PlaceInput = { area: string; level: string; labor: string };
type Kind = "interior" | "surface";
type Category = "EXPLORATION" | "PRODUCTION";

const clean = (text: string) => text.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
const token = (text: string) => normalizeNameToken(clean(text));

const models = {
  interior: { area: "interiorArea", level: "interiorLevel", labor: "interiorLabor", areaFk: "interiorAreaId", levelFk: "interiorLevelId" },
  surface: { area: "surfaceArea", level: "surfaceLevel", labor: "surfaceLabor", areaFk: "surfaceAreaId", levelFk: "surfaceLevelId" },
} as const;

// La abreviación es obligatoria y única dentro de su padre: se arma con el nombre y se numera si ya existe.
function freeAbbreviation(name: string, taken: Set<string>) {
  const base = (normalizeNameToken(clean(name)).replace(/-/g, "") || "N").slice(0, 12);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${base.slice(0, 10)}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new HttpError(`No se pudo generar una abreviación libre para '${name}'`, 409);
}

export async function resolveOrCreatePlace(kind: Kind, place: PlaceInput, category: Category, userId?: number) {
  const m = models[kind];
  const db = prisma as any;
  const wanted = { area: clean(place.area), level: clean(place.level), labor: clean(place.labor) };
  if (!wanted.area || !wanted.level || !wanted.labor) {
    throw new HttpError("La ubicación de la muestra debe indicar área, nivel y labor.", 400);
  }
  const created: string[] = [];

  const areas: any[] = await db[m.area].findMany({ where: { category } });
  let area = areas.find((a) => token(a.name) === token(wanted.area) || normalizeNameToken(a.abbreviation) === token(wanted.area));
  if (!area) {
    area = await db[m.area].create({
      data: {
        name: wanted.area,
        abbreviation: freeAbbreviation(wanted.area, new Set(areas.map((a) => a.abbreviation))),
        category,
        createdById: userId,
        updatedById: userId,
      },
    });
    created.push(`área '${wanted.area}'`);
  }

  const levels: any[] = await db[m.level].findMany({ where: { [m.areaFk]: area.id } });
  let level = levels.find((l) => token(l.name) === token(wanted.level) || normalizeNameToken(l.abbreviation) === token(wanted.level));
  if (!level) {
    level = await db[m.level].create({
      data: {
        [m.areaFk]: area.id,
        name: wanted.level,
        abbreviation: freeAbbreviation(wanted.level, new Set(levels.map((l) => l.abbreviation))),
        createdById: userId,
        updatedById: userId,
      },
    });
    created.push(`nivel '${wanted.level}'`);
  }

  const labors: any[] = await db[m.labor].findMany({ where: { [m.levelFk]: level.id } });
  let labor = labors.find((l) => token(l.name) === token(wanted.labor) || normalizeNameToken(l.abbreviation) === token(wanted.labor));
  if (!labor) {
    labor = await db[m.labor].create({
      data: {
        [m.levelFk]: level.id,
        name: wanted.labor,
        abbreviation: freeAbbreviation(wanted.labor, new Set(labors.map((l) => l.abbreviation))),
        createdById: userId,
        updatedById: userId,
      },
    });
    created.push(`labor '${wanted.labor}'`);
  }

  if (created.length) logger.info({ kind, userId, created }, "Ubicación creada desde una muestra enviada con nombres");
  return { ...labor, level: { ...level, area } };
}
