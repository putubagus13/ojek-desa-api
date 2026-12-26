-- Perbaikan CHECK dari 20261226163755_order_map_points. Di PostgreSQL, CHECK yang bernilai NULL
-- (bukan false) dianggap lolos, jadi `lat` terisi dengan `lng` NULL (atau sebaliknya) ikut diterima
-- padahal maksudnya berpasangan. IS NOT NULL ditulis eksplisit supaya setengah pasangan ditolak.
-- Ditulis sebagai migrasi baru, bukan mengubah yang lama, karena yang lama sudah terpasang di
-- database dev dan e2e (checksum-nya tidak boleh berubah). Nama CHECK tetap sama.
ALTER TABLE "Order" DROP CONSTRAINT "Order_pickup_point_valid";
ALTER TABLE "Order" DROP CONSTRAINT "Order_drop_point_valid";

ALTER TABLE "Order" ADD CONSTRAINT "Order_pickup_point_valid" CHECK (
  ("pickupLat" IS NULL AND "pickupLng" IS NULL)
  OR (
    "pickupLat" IS NOT NULL AND "pickupLng" IS NOT NULL
    AND "pickupLat" BETWEEN -90 AND 90 AND "pickupLng" BETWEEN -180 AND 180
    AND "pickupLandmarkId" IS NULL
  )
);

ALTER TABLE "Order" ADD CONSTRAINT "Order_drop_point_valid" CHECK (
  ("dropLat" IS NULL AND "dropLng" IS NULL)
  OR (
    "dropLat" IS NOT NULL AND "dropLng" IS NOT NULL
    AND "dropLat" BETWEEN -90 AND 90 AND "dropLng" BETWEEN -180 AND 180
    AND "dropLandmarkId" IS NULL
  )
);
