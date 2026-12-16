ALTER TABLE `metadata_cache` ADD `bytes` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE metadata_cache SET bytes = length(CAST(payload AS BLOB)) + length(CAST(key AS BLOB));
