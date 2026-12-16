CREATE TABLE `metadata_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`account` text NOT NULL,
	`payload` text NOT NULL,
	`expires` integer NOT NULL,
	`touched` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `metadata_expiry` ON `metadata_cache` (`expires`);--> statement-breakpoint
CREATE INDEX `metadata_lru` ON `metadata_cache` (`scope`,`touched`);