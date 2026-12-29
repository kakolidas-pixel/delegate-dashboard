CREATE TABLE `ai_call` (
	`key` text PRIMARY KEY NOT NULL,
	`result` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `ai_job` ADD `amendment_id` integer;--> statement-breakpoint
ALTER TABLE `ai_job` ADD `priority` integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE `ai_job` ADD `ref` text;--> statement-breakpoint
ALTER TABLE `ai_job` ADD `progress` text;