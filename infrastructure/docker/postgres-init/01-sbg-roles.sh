#!/bin/sh
# Runs once on an empty data volume. Creates least-privilege roles and the platform DB (spec §6.1).
set -e
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
  -v mig="$SBG_MIGRATOR_PASSWORD" -v app="$SBG_PLATFORM_APP_PASSWORD" -v prov="$SBG_PROVISIONER_PASSWORD" <<'SQL'
CREATE ROLE sbg_migrator LOGIN PASSWORD :'mig';
CREATE ROLE sbg_platform_app LOGIN PASSWORD :'app';
CREATE ROLE sbg_provisioner LOGIN PASSWORD :'prov' CREATEDB CREATEROLE;
-- provisioner must be able to create tenant DBs owned by sbg_migrator
GRANT sbg_migrator TO sbg_provisioner WITH INHERIT FALSE, SET TRUE;

CREATE DATABASE sbg_platform OWNER sbg_migrator;
REVOKE ALL ON DATABASE sbg_platform FROM PUBLIC;
GRANT CONNECT ON DATABASE sbg_platform TO sbg_platform_app;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
GRANT CONNECT ON DATABASE postgres TO sbg_provisioner;

\c sbg_platform
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO sbg_platform_app;
ALTER DEFAULT PRIVILEGES FOR ROLE sbg_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sbg_platform_app;
SQL
