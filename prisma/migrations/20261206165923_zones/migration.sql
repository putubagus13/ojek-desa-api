-- CreateTable
CREATE TABLE "Zone" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Zone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ZoneNeighbor" (
    "zoneId" TEXT NOT NULL,
    "neighborId" TEXT NOT NULL,

    CONSTRAINT "ZoneNeighbor_pkey" PRIMARY KEY ("zoneId","neighborId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Zone_code_key" ON "Zone"("code");

-- CreateIndex
CREATE INDEX "ZoneNeighbor_neighborId_idx" ON "ZoneNeighbor"("neighborId");

-- AddForeignKey
ALTER TABLE "ZoneNeighbor" ADD CONSTRAINT "ZoneNeighbor_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "Zone"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZoneNeighbor" ADD CONSTRAINT "ZoneNeighbor_neighborId_fkey" FOREIGN KEY ("neighborId") REFERENCES "Zone"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Manual: zona tidak boleh bertetangga dengan dirinya sendiri (cadangan bagi validasi aplikasi).
ALTER TABLE "ZoneNeighbor" ADD CONSTRAINT "ZoneNeighbor_not_self_check" CHECK ("zoneId" <> "neighborId");
