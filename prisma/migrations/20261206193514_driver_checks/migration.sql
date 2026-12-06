-- Aturan yang harus selalu benar apa pun jalur penulisnya (API, bot, job):
-- driver READY selalu punya zona, dan hanya driver ACTIVE yang boleh berstatus kerja selain OFF.
ALTER TABLE "Driver" ADD CONSTRAINT "Driver_ready_has_zone_check"
  CHECK ("workStatus" <> 'READY' OR "zoneId" IS NOT NULL);
ALTER TABLE "Driver" ADD CONSTRAINT "Driver_work_requires_active_check"
  CHECK ("accountStatus" = 'ACTIVE' OR "workStatus" = 'OFF');
