-- CreateEnum
CREATE TYPE "ServiceType" AS ENUM ('OJEK', 'ANTAR', 'TITIP', 'MAKAN', 'SEKOLAH');

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key")
);
