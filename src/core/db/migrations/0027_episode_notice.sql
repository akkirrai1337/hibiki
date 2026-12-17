CREATE TABLE `episode_notice` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` text NOT NULL,
	`anime_id` text NOT NULL,
	`title` text NOT NULL,
	`poster_url` text,
	`group_id` text NOT NULL,
	`group_title` text NOT NULL,
	`episode_id` text NOT NULL,
	`numbers` text NOT NULL,
	`created_at` integer NOT NULL,
	`read` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE INDEX `episode_notice_created` ON `episode_notice` (`created_at`);