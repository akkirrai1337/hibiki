CREATE TABLE `tracker_sync_state` (
	`tracker` text NOT NULL,
	`remote_media` integer NOT NULL,
	`synced_at` integer NOT NULL,
	`remote_progress` integer NOT NULL,
	`remote_status` text,
	`remote_score` integer,
	`remote_updated` integer,
	`local_progress` integer,
	`local_category` text,
	PRIMARY KEY(`tracker`, `remote_media`)
);
--> statement-breakpoint
ALTER TABLE `tracker_links` ADD `mal_id` integer;--> statement-breakpoint
ALTER TABLE `tracker_links` ADD `tracking` integer DEFAULT 0 NOT NULL;