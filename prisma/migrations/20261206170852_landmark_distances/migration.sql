-- CreateTable
CREATE TABLE "LandmarkDistance" (
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "meters" INTEGER NOT NULL,
    "isManual" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LandmarkDistance_pkey" PRIMARY KEY ("fromId","toId")
);

-- CreateIndex
CREATE INDEX "LandmarkDistance_toId_idx" ON "LandmarkDistance"("toId");

-- AddForeignKey
ALTER TABLE "LandmarkDistance" ADD CONSTRAINT "LandmarkDistance_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "Landmark"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandmarkDistance" ADD CONSTRAINT "LandmarkDistance_toId_fkey" FOREIGN KEY ("toId") REFERENCES "Landmark"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Manual: batas data yang tidak mungkin, sebagai cadangan bagi validasi aplikasi.
ALTER TABLE "LandmarkDistance" ADD CONSTRAINT "LandmarkDistance_meters_check" CHECK ("meters" >= 0);
ALTER TABLE "LandmarkDistance" ADD CONSTRAINT "LandmarkDistance_not_self_check" CHECK ("fromId" <> "toId");
