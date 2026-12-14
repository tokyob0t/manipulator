// Generado por scripts/embed-migrations.ts. No editar a mano.
export const MIGRATIONS_ID = "0bfd156d3547";

export const MIGRATIONS: Record<string, string> = {
  "0000_cold_scarlet_witch.sql": "CREATE TABLE IF NOT EXISTS `items` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`provider` text NOT NULL,\n\t`url` text NOT NULL,\n\t`title` text NOT NULL,\n\t`subtitle` text,\n\t`thumbnail` text,\n\t`durationSec` real,\n\t`status` text DEFAULT 'queued' NOT NULL,\n\t`positionSec` real DEFAULT 0 NOT NULL,\n\t`sort` integer NOT NULL,\n\t`addedAt` integer NOT NULL,\n\t`error` text\n);\n--> statement-breakpoint\nCREATE INDEX IF NOT EXISTS `items_sort` ON `items` (`sort`);--> statement-breakpoint\nCREATE TABLE IF NOT EXISTS `kv` (\n\t`key` text PRIMARY KEY NOT NULL,\n\t`value` text NOT NULL\n);\n",
  "meta/_journal.json": "{\n  \"version\": \"7\",\n  \"dialect\": \"sqlite\",\n  \"entries\": [\n    {\n      \"idx\": 0,\n      \"version\": \"6\",\n      \"when\": 1797209505375,\n      \"tag\": \"0000_cold_scarlet_witch\",\n      \"breakpoints\": true\n    }\n  ]\n}"
};
