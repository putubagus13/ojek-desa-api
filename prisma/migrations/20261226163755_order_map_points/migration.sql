-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "dropLat" DOUBLE PRECISION,
ADD COLUMN     "dropLng" DOUBLE PRECISION,
ADD COLUMN     "pickupLat" DOUBLE PRECISION,
ADD COLUMN     "pickupLng" DOUBLE PRECISION;

-- Koordinat titik bebas berpasangan, dalam rentang, dan hanya untuk titik bebas (bukan patokan).
-- Ditulis manual: Prisma tidak mengenal CHECK. Lihat ADR-0025.
ALTER TABLE "Order" ADD CONSTRAINT "Order_pickup_point_valid" CHECK (
  ("pickupLat" IS NULL AND "pickupLng" IS NULL)
  OR ("pickupLat" BETWEEN -90 AND 90 AND "pickupLng" BETWEEN -180 AND 180 AND "pickupLandmarkId" IS NULL)
);

ALTER TABLE "Order" ADD CONSTRAINT "Order_drop_point_valid" CHECK (
  ("dropLat" IS NULL AND "dropLng" IS NULL)
  OR ("dropLat" BETWEEN -90 AND 90 AND "dropLng" BETWEEN -180 AND 180 AND "dropLandmarkId" IS NULL)
);
