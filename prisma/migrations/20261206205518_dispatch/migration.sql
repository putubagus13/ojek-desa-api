-- CreateEnum
CREATE TYPE "DispatchMode" AS ENUM ('AUTO', 'MANUAL');

-- CreateEnum
CREATE TYPE "RoundStatus" AS ENUM ('OPEN', 'CLOSED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InterestResult" AS ENUM ('WON', 'LOST_ZONE', 'LOST_ORDERS', 'LOST_WAIT', 'LOST_TIME', 'INELIGIBLE');

-- CreateTable
CREATE TABLE "DispatchRound" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "mode" "DispatchMode" NOT NULL,
    "status" "RoundStatus" NOT NULL DEFAULT 'OPEN',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "opensAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closesAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "winnerDriverId" TEXT,
    "decidedBy" "ActorType",
    "decidedByUserId" TEXT,
    "reason" TEXT,
    "telegramMessageId" INTEGER,

    CONSTRAINT "DispatchRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DispatchInterest" (
    "roundId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "tappedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "zoneIdAtTap" TEXT NOT NULL,
    "result" "InterestResult",

    CONSTRAINT "DispatchInterest_pkey" PRIMARY KEY ("roundId","driverId")
);

-- CreateIndex
CREATE INDEX "DispatchRound_orderId_status_idx" ON "DispatchRound"("orderId", "status");

-- CreateIndex
CREATE INDEX "DispatchRound_status_closesAt_idx" ON "DispatchRound"("status", "closesAt");

-- CreateIndex
CREATE INDEX "DispatchInterest_driverId_idx" ON "DispatchInterest"("driverId");

-- AddForeignKey
ALTER TABLE "DispatchRound" ADD CONSTRAINT "DispatchRound_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchRound" ADD CONSTRAINT "DispatchRound_winnerDriverId_fkey" FOREIGN KEY ("winnerDriverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchInterest" ADD CONSTRAINT "DispatchInterest_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "DispatchRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchInterest" ADD CONSTRAINT "DispatchInterest_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
