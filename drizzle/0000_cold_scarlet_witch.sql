CREATE TABLE IF NOT EXISTS `items` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`subtitle` text,
	`thumbnail` text,
	`durationSec` real,
	`status` text DEFAULT 'queued' NOT NULL,
	`positionSec` real DEFAULT 0 NOT NULL,
	`sort` integer NOT NULL,
	`addedAt` integer NOT NULL,
	`error` text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `items_sort` ON `items` (`sort`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `kv` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
