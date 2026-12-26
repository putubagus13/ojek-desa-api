import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { envelope } from '../../../common/dto/envelope';
import { MAX_LATITUDE, MAX_LONGITUDE } from '../../../common/utils/coordinates';
import { MAP_LINK_MAX_LENGTH } from '../locations.constants';

const resolveMapLinkBodySchema = z.strictObject({
  url: z.string().trim().min(1).max(MAP_LINK_MAX_LENGTH).meta({
    description: 'Link Google Maps (penuh atau pendek) yang disalin dari WhatsApp',
    example: 'https://maps.google.com/?q=-5.230958,105.820786',
  }),
});

const mapLinkResultSchema = z.object({
  lat: z.number().meta({ example: -5.230958 }),
  lng: z.number().meta({ example: 105.820786 }),
  text: z.string().nullable().meta({
    description:
      'Alamat dari reverse geocode. `null` bila alamat tidak ditemukan atau gateway peta tidak bisa dihubungi; koordinat tetap berlaku.',
    example: 'Jalan Raya Karang Anyar, Karang Anyar, Lampung Timur',
  }),
});

const pointSchema = z.strictObject({
  lat: z.number().min(-MAX_LATITUDE).max(MAX_LATITUDE),
  lng: z.number().min(-MAX_LONGITUDE).max(MAX_LONGITUDE),
});

const endpointSchema = z
  .union([pointSchema, z.strictObject({ landmarkId: z.string().min(1) })])
  .meta({ description: 'Titik bebas (`{ lat, lng }`) atau patokan (`{ landmarkId }`)' });

const routeDistanceBodySchema = z.strictObject({ from: endpointSchema, to: endpointSchema });

const routeDistanceResultSchema = z.object({
  distanceMeters: z.number().int().meta({
    description: 'Jarak rute motor dari `from` ke `to`, meter bulat',
    example: 1108,
  }),
});

export class ResolveMapLinkBodyDto extends createZodDto(resolveMapLinkBodySchema) {}
export class MapLinkResponseDto extends createZodDto(envelope(mapLinkResultSchema)) {}
export class RouteDistanceBodyDto extends createZodDto(routeDistanceBodySchema) {}
export class RouteDistanceResponseDto extends createZodDto(envelope(routeDistanceResultSchema)) {}

export type MapLinkResult = z.infer<typeof mapLinkResultSchema>;
export type DistanceEndpoint = z.infer<typeof endpointSchema>;
export type RouteDistanceResult = z.infer<typeof routeDistanceResultSchema>;
