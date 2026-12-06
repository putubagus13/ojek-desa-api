// Dijalankan Jest sebelum modul aplikasi di-import. ConfigModule memvalidasi env saat
// import, jadi nilai ini tidak bisa diset di dalam file test. process.env menang atas .env.
process.env.LOG_LEVEL = 'silent';
