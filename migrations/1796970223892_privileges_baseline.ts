import { sql, type Kysely } from 'kysely';

// Runs as ledgerx_owner. Every table/sequence ledgerx_owner creates in
// schema public from now on gets ONLY these privileges for ledgerx_app.
// UPDATE/DELETE are never granted by default: a migration that needs them
// must grant them explicitly (preferably per column).

export async function up(db: Kysely<any>): Promise<void> {
  await sql`GRANT USAGE ON SCHEMA public TO ledgerx_app`.execute(db);

  await sql`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT ON TABLES TO ledgerx_app
  `.execute(db);

  await sql`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO ledgerx_app
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE USAGE, SELECT ON SEQUENCES FROM ledgerx_app
  `.execute(db);

  await sql`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE SELECT, INSERT ON TABLES FROM ledgerx_app
  `.execute(db);

  await sql`REVOKE USAGE ON SCHEMA public FROM ledgerx_app`.execute(db);
}