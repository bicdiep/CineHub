import { readFile } from 'node:fs/promises';

const AI_MIGRATION_FILES = [
  '001_extensions_accounts.sql',
  '002_catalog.sql',
  '005_ai.sql',
  '008_ai_usage_daily.sql',
] as const;

/**
 * Loads the authoritative SQL migrations required by AI Assistant (`001`, `002`, `005`, `008`)
 * directly from `db/migrations/`, stripping database-wide `CREATE EXTENSION` statements so each
 * integration test suite can execute inside its own isolated temporary PostgreSQL schema.
 */
export async function loadAiMigrationsSql(): Promise<string> {
  const chunks = await Promise.all(
    AI_MIGRATION_FILES.map(async (filename) => {
      const fileUrl = new URL(`../../../../../db/migrations/${filename}`, import.meta.url);
      const raw = await readFile(fileUrl, 'utf8');
      return raw.replace(/^\s*CREATE\s+EXTENSION\b[^;]*;\s*$/gim, '');
    }),
  );
  return chunks.join('\n\n');
}

export async function readMigration008Sql(): Promise<string> {
  const fileUrl = new URL('../../../../../db/migrations/008_ai_usage_daily.sql', import.meta.url);
  return readFile(fileUrl, 'utf8');
}

export async function readFullSchemaSql(): Promise<string> {
  const schemaUrl = new URL('../../../../../db/migrations/schema.sql', import.meta.url);
  return readFile(schemaUrl, 'utf8');
}
