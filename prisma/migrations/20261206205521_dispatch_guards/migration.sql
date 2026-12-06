-- Jaminan yang harus benar apa pun jalur penulisnya (API, bot, job, SQL manual).

-- Satu order hanya boleh punya satu ronde yang sedang terbuka.
CREATE UNIQUE INDEX "DispatchRound_one_open_per_order"
  ON "DispatchRound" ("orderId") WHERE "status" = 'OPEN';

-- Satu driver tidak boleh memegang dua order aktif sekaligus (NFR-03).
CREATE UNIQUE INDEX "Order_one_active_per_driver"
  ON "Order" ("driverId")
  WHERE "driverId" IS NOT NULL AND "status" IN ('ASSIGNED', 'HEADING_PICKUP', 'ON_TRIP');

-- Order yang sudah ditetapkan atau berjalan selalu punya driver.
ALTER TABLE "Order" ADD CONSTRAINT "Order_active_has_driver_check"
  CHECK ("status" NOT IN ('ASSIGNED', 'HEADING_PICKUP', 'ON_TRIP') OR "driverId" IS NOT NULL);
