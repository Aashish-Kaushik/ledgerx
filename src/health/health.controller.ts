import { Controller, Get, Inject } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { KYSELY } from '../database/database.constants.js';
import type { Database } from '../database/database.types.js';

@Controller('health')
export class HealthController {
  constructor(@Inject(KYSELY) private readonly db: Kysely<Database>) {}

  @Get()
  async check() {
    await sql`SELECT 1`.execute(this.db);
    return { status: 'ok', database: 'up' };
  }
}