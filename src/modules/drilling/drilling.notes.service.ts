import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { HttpError } from "../../errors/http.error.js";
import { geologyObservations } from "./drilling.geology.observations.js";

async function assertHole(holeId: string) {
  const hole = await prisma.drillingHole.findUnique({ where: { id: holeId }, select: { id: true } });
  if (!hole) throw new HttpError("Pozo: no encontrado.", 404);
}

// Quién escribió cada nota: se resuelve el nombre porque la bitácora guarda solo el id del usuario.
async function withAuthors<T extends { createdById: number | null; updatedById: number | null }>(notes: T[]) {
  const ids = [...new Set(notes.flatMap((note) => [note.createdById, note.updatedById]).filter((id): id is number => id !== null))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } }) : [];
  const names = new Map(users.map((user) => [user.id, user.nombre]));
  return notes.map((note) => ({
    ...note,
    createdByName: note.createdById === null ? null : names.get(note.createdById) ?? null,
    updatedByName: note.updatedById === null ? null : names.get(note.updatedById) ?? null,
  }));
}

function friendly(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") throw new HttpError("Nota de la bitácora: no encontrada.", 404);
  throw error;
}

const toData = (data: Record<string, unknown>) => ({ ...data, ...(typeof data.date === "string" ? { date: new Date(data.date) } : {}) });

// Las notas que crea el sistema al cambiar un dato protegido son el registro de ese cambio: no se tocan.
async function assertEditable(id: string) {
  const note = await prisma.drillingHoleNote.findUnique({ where: { id }, select: { automatic: true } });
  if (note?.automatic) throw new HttpError("Esta nota la registró el sistema al cambiar un dato del pozo: no se puede editar ni eliminar.", 409);
}

// Al justificar una observación se guarda cómo estaba el dato, calculado aquí y no por quien envía la nota.
async function observationLink(holeId: string, key: unknown) {
  if (typeof key !== "string") return {};
  const review = await geologyObservations.review(holeId);
  const item = review.items.find((entry) => entry.key === key);
  if (!item) throw new HttpError("La observación ya no existe: vuelve a revisar.", 409);
  return { observationKey: key, observationSnapshot: item.fingerprint };
}

const flatten = <T extends { hole: { code: string } }>({ hole, ...note }: T) => ({ ...note, holeCode: hole.code });

export const holeNotes = {
  // Todas las notas, o solo las de un pozo. Más recientes primero.
  async list(holeId?: string) {
    if (holeId) await assertHole(holeId);
    const notes = await prisma.drillingHoleNote.findMany({
      ...(holeId ? { where: { holeId } } : {}),
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      include: { hole: { select: { code: true } } },
    });
    return withAuthors(notes.map(flatten));
  },

  async create(holeId: string, data: Record<string, unknown>, userId?: number) {
    await assertHole(holeId);
    const { observationKey, ...fields } = data;
    const link = await observationLink(holeId, observationKey);
    const note = await prisma.drillingHoleNote.create({
      data: { ...(toData(fields) as Prisma.DrillingHoleNoteUncheckedCreateInput), ...link, holeId, createdById: userId ?? null, updatedById: userId ?? null },
      include: { hole: { select: { code: true } } },
    });
    return (await withAuthors([flatten(note)]))[0];
  },

  async update(id: string, data: Record<string, unknown>, userId?: number) {
    await assertEditable(id);
    const note = await prisma.drillingHoleNote
      .update({
        where: { id },
        data: { ...(toData(data) as Prisma.DrillingHoleNoteUncheckedUpdateInput), updatedById: userId ?? null },
        include: { hole: { select: { code: true } } },
      })
      .catch(friendly);
    return (await withAuthors([flatten(note)]))[0];
  },

  async remove(id: string) {
    await assertEditable(id);
    await prisma.drillingHoleNote.delete({ where: { id } }).catch(friendly);
    return { id };
  },
};
