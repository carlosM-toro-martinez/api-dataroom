-- CreateEnum
CREATE TYPE "DrillingNoteCategory" AS ENUM ('DEPTH', 'TRAJECTORY', 'LOCATION', 'EQUIPMENT', 'GEOLOGY', 'SAMPLING', 'SCHEDULE', 'OTHER');

-- CreateTable
CREATE TABLE "DrillingHoleNote" (
    "id" TEXT NOT NULL,
    "holeId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "category" "DrillingNoteCategory" NOT NULL DEFAULT 'OTHER',
    "title" TEXT NOT NULL,
    "change" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "previousValue" TEXT,
    "newValue" TEXT,
    "atDepth" DOUBLE PRECISION,
    "decidedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdById" INTEGER,
    "updatedById" INTEGER,

    CONSTRAINT "DrillingHoleNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DrillingHoleNote_holeId_date_idx" ON "DrillingHoleNote"("holeId", "date");

-- AddForeignKey
ALTER TABLE "DrillingHoleNote" ADD CONSTRAINT "DrillingHoleNote_holeId_fkey" FOREIGN KEY ("holeId") REFERENCES "DrillingHole"("id") ON DELETE CASCADE ON UPDATE CASCADE;
