import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** Hanya AUTO di S5; MANUAL (butuh Kunci Dispatch) menyusul di S6 sehingga ditolak validasi. */
const dispatchBodySchema = z.strictObject({
  mode: z
    .literal('AUTO')
    .meta({ description: 'Mode dispatch. Saat ini hanya `AUTO`.', example: 'AUTO' }),
});

export class DispatchBodyDto extends createZodDto(dispatchBodySchema) {}
