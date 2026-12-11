#!/bin/bash
set -euo pipefail

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner="$POSTGRES_USER" \
  -v db="$POSTGRES_DB" \
  -v app_user="$LEDGERX_APP_USER" \
  -v app_password="$LEDGERX_APP_PASSWORD" <<-'EOSQL'
-- Runtime role: can log in, nothing else. Table grants come in Step 5 migrations.
CREATE ROLE :"app_user" LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE;

-- Separate database for integration tests, so tests never touch dev data.
CREATE DATABASE ledgerx_test OWNER :"owner";

-- Remove the default "every role can connect / create temp tables" grant,
-- then grant access only to the roles that need it.
REVOKE CONNECT, TEMPORARY ON DATABASE :"db"        FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE ledgerx_test FROM PUBLIC;
GRANT  CONNECT            ON DATABASE :"db"        TO :"app_user";
GRANT  CONNECT, TEMPORARY ON DATABASE ledgerx_test TO :"app_user";
EOSQL