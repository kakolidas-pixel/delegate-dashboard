CREATE TABLE `ai_job` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`cache_key` text NOT NULL,
	`document_id` integer NOT NULL,
	`subject` text NOT NULL,
	`input` text NOT NULL,
	`model` text NOT NULL,
	`result` text,
	`error` text,
	`error_code` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`requested_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`not_before` integer,
	`started_at` integer,
	`finished_at` integer,
	`latency_ms` integer,
	FOREIGN KEY (`document_id`) REFERENCES `document`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_job_live` ON `ai_job` (`cache_key`) WHERE status in ('pending', 'running');--> statement-breakpoint
CREATE INDEX `ai_job_status` ON `ai_job` (`status`);--> statement-breakpoint
CREATE INDEX `ai_job_key` ON `ai_job` (`cache_key`);