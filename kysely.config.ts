import { defineConfig } from 'kysely-ctl';
import { PostgresDialect } from 'kysely';
import pg from 'pg';

// Load .env for local runs. In CI and production, variables come from the
// environment instead, so a missing file is not an error.
try {
  process.loadEnvFile('.env');
} catch {
  /* no .env file: rely on real environment variables */
}

const connectionString = process.env.DATABASE_MIGRATION_URL;
if (!connectionString) {
  throw new Error('DATABASE_MIGRATION_URL is not set');
}

export default defineConfig({
  dialect: new PostgresDialect({
    pool: new pg.Pool({ connectionString, max: 1 }),
  }),
  migrations: {
    migrationFolder: 'migrations',
  },
});