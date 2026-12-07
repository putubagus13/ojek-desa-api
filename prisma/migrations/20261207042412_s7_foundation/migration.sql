-- AlterTable
ALTER TABLE "Driver" ADD COLUMN     "idleAskedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "rating" INTEGER;

-- CreateTable
CREATE TABLE "JobRun" (
    "name" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "ranAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobRun_pkey" PRIMARY KEY ("name","dayKey")
);

-- Penilaian customer hanya 1..5 (FR-ORD-08); aplikasi memvalidasi lebih dulu, ini jaring pengaman.
ALTER TABLE "Order" ADD CONSTRAINT "Order_rating_range" CHECK ("rating" IS NULL OR ("rating" >= 1 AND "rating" <= 5));
