import { Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import './pg-types.js';
import { KYSELY } from './database.constants.js';
import type { Database } from './database.types.js';
import type { Env } from '../config/env.schema.js';

@Module({
  providers: [
    {
      provide: KYSELY,
      inject: [ConfigService],
      useFactory: async (config: ConfigService<Env, true>) => {
        const logger = new Logger('Database');

        const pool = new pg.Pool({
          connectionString: config.get('DATABASE_URL', { infer: true }),
          application_name: 'ledgerx-api',
          max: 10,
          connectionTimeoutMillis: 5_000,
          statement_timeout: 10_000,
          lock_timeout: 5_000,
          idle_in_transaction_session_timeout: 15_000,
        });

        // An idle client can lose its connection (DB restart, network blip).
        // Without this listener, that error is unhandled and crashes the process.
        pool.on('error', (err) => logger.error(`Idle client error: ${err.message}`));

        const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });

        // Fail fast: a wrong password or unreachable DB stops startup here.
        await sql`SELECT 1`.execute(db);
        logger.log('Connected to PostgreSQL as ledgerx-api');

        return db;
      },
    },
  ],
  exports: [KYSELY],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(KYSELY) private readonly db: Kysely<Database>) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.destroy(); // waits for checked-out clients, then closes the pool
  }
}