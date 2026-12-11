import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  DATABASE_URL: z.url(),
  DATABASE_MIGRATION_URL: z.url(),

  REDIS_URL: z.url(),

  // Comma-separated "host:port" list -> string[]
  KAFKA_BROKERS: z
    .string()
    .min(1)
    .transform((value) => value.split(',').map((broker) => broker.trim())),
});

export type Env = z.infer<typeof envSchema>;