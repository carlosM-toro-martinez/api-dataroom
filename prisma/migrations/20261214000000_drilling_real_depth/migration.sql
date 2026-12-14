-- Solo agrega columnas: metros perforados reales anotados a mano.
ALTER TABLE "DrillingHole"
  ADD COLUMN "realDepth" DOUBLE PRECISION,
  ADD COLUMN "realDepthAt" TIMESTAMP(3),
  ADD COLUMN "realDepthById" INTEGER;
