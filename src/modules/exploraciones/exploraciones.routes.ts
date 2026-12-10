import { Router } from "express";
import { z } from "zod";
import { auditEvent } from "../../config/audit.js";
import { exploracionesController } from "./exploraciones.controller.js";
import { validate } from "../../middleware/validate.middleware.js";
import {
  createMuestraSchema,
  createElementoSchema,
  getMuestrasQuerySchema,
} from "./exploraciones.schema.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requirePermission, sampleModules } from "../../middleware/permission.middleware.js";

const router = Router();

// El teléfono avisa cuando una muestra guardada sin internet no se pudo enviar y por qué: así el motivo real
// queda en la bitácora del sistema y no solo en el aparato.
const syncFailuresSchema = z.object({
  items: z.array(z.object({
    localId: z.string().max(120),
    name: z.string().max(200).optional(),
    module: z.string().max(20).optional(),
    message: z.string().max(1500),
  }).strict()).min(1).max(50),
}).strict();

router.use(authenticate);
router.use(requirePermission(sampleModules));

router.post("/sync-failures", validate(syncFailuresSchema), async (req, res) => {
  for (const item of req.body.items as z.infer<typeof syncFailuresSchema>["items"]) {
    await auditEvent({
      action: "SYNC_FAILED",
      entity: "muestras",
      recordId: item.localId,
      label: item.name ?? null,
      detail: { modulo: item.module ?? null, motivo: item.message },
    });
  }
  res.status(204).end();
});

router.post("/muestras", validate(createMuestraSchema), exploracionesController.crearMuestra);
router.get("/muestras", validate(getMuestrasQuerySchema), exploracionesController.listarMuestras);
router.get("/muestras/:id", exploracionesController.obtenerMuestraPorId);
router.put(
  "/muestras/:id",
  validate(createMuestraSchema),
  exploracionesController.actualizarMuestra,
);

router.post("/elementos", validate(createElementoSchema), exploracionesController.crearElemento);
router.get("/elementos", exploracionesController.listarElementos);

router.get("/laboratorios", exploracionesController.listarLaboratorios);

router.get("/ubicaciones", exploracionesController.listarUbicaciones);
router.get("/muestras-todas", exploracionesController.listarTodasMuestras);
router.get("/resultados", exploracionesController.listarResultados);

export default router;
