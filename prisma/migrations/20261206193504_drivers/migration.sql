-- CreateEnum
CREATE TYPE "DriverAccountStatus" AS ENUM ('PENDING_ACTIVATION', 'LINKED', 'ACTIVE', 'SUSPENDED', 'INACTIVE', 'ON_LEAVE');

-- CreateEnum
CREATE TYPE "DriverWorkStatus" AS ENUM ('OFF', 'READY', 'BUSY', 'BREAK', 'UNRESPONSIVE');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "driverId" TEXT;

-- CreateTable
CREATE TABLE "Driver" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "vehicle" TEXT NOT NULL,
    "plate" TEXT NOT NULL,
    "photoKey" TEXT,
    "telegramUserId" BIGINT,
    "activationCodeHash" TEXT,
    "activationExpiresAt" TIMESTAMP(3),
    "accountStatus" "DriverAccountStatus" NOT NULL DEFAULT 'PENDING_ACTIVATION',
    "workStatus" "DriverWorkStatus" NOT NULL DEFAULT 'OFF',
    "zoneId" TEXT,
    "headingToZone" BOOLEAN NOT NULL DEFAULT false,
    "readySince" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Driver_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Driver_phone_key" ON "Driver"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "Driver_telegramUserId_key" ON "Driver"("telegramUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Driver_activationCodeHash_key" ON "Driver"("activationCodeHash");

-- CreateIndex
CREATE INDEX "Driver_accountStatus_workStatus_idx" ON "Driver"("accountStatus", "workStatus");

-- CreateIndex
CREATE INDEX "Driver_zoneId_idx" ON "Driver"("zoneId");

-- CreateIndex
CREATE INDEX "Order_driverId_idx" ON "Order"("driverId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Driver" ADD CONSTRAINT "Driver_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "Zone"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
