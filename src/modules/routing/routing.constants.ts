/** Batas koordinat per permintaan Table API pada server OSRM bawaan (`--max-table-size 100`). */
export const ROUTING_MAX_POINTS = 100;

/** Menunggu layanan routing lebih lama dari ini dianggap gagal, agar permintaan admin tidak menggantung. */
export const ROUTING_TIMEOUT_MS = 15_000;
