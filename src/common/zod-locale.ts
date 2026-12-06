import { z } from 'zod';

// Pesan validasi zod dalam Bahasa Indonesia (error ke user wajib berbahasa Indonesia).
// Efek global; cukup diimpor sekali sebelum validasi pertama berjalan.
z.config(z.locales.id());
