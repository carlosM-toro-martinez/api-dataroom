-- Solo agrega columnas: las notas existentes quedan igual.
ALTER TABLE "DrillingHoleNote"
  ADD COLUMN "observationKey" TEXT,
  ADD COLUMN "observationSnapshot" TEXT,
  ADD COLUMN "automatic" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "DrillingHoleNote_observationKey_idx" ON "DrillingHoleNote"("observationKey");
