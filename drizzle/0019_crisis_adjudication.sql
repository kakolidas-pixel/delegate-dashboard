CREATE TABLE `crisis_case` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`assignee_id` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	`adjudication_id` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignee_id`) REFERENCES `eb_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`adjudication_id`) REFERENCES `crisis_entity`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_case_document` (
	`instance_id` integer NOT NULL,
	`document_id` text NOT NULL,
	`case_id` text NOT NULL,
	`read_version` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `document_id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`case_id`) REFERENCES `crisis_case`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_case_note` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`case_id` text NOT NULL,
	`body` text NOT NULL,
	`author` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`case_id`) REFERENCES `crisis_case`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_clarification` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`document_id` text NOT NULL,
	`version` integer NOT NULL,
	`question` text NOT NULL,
	`asked_by` text NOT NULL,
	`asked_at` integer NOT NULL,
	`answer` text,
	`answered_at` integer,
	`cancelled_at` integer,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_document_link` (
	`instance_id` integer NOT NULL,
	`from_id` text NOT NULL,
	`to_id` text NOT NULL,
	`relation` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `from_id`, `to_id`, `relation`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`from_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`to_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_ai_job` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`cache_key` text NOT NULL,
	`document_id` integer,
	`crisis_ref` text,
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
INSERT INTO `__new_ai_job`("id", "kind", "status", "cache_key", "document_id", "crisis_ref", "subject", "input", "model", "result", "error", "error_code", "attempts", "requested_by", "created_at", "not_before", "started_at", "finished_at", "latency_ms") SELECT "id", "kind", "status", "cache_key", "document_id", NULL, "subject", "input", "model", "result", "error", "error_code", "attempts", "requested_by", "created_at", "not_before", "started_at", "finished_at", "latency_ms" FROM `ai_job`;--> statement-breakpoint
DROP TABLE `ai_job`;--> statement-breakpoint
ALTER TABLE `__new_ai_job` RENAME TO `ai_job`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `ai_job_live` ON `ai_job` (`cache_key`) WHERE status in ('pending', 'running');--> statement-breakpoint
CREATE INDEX `ai_job_status` ON `ai_job` (`status`);--> statement-breakpoint
CREATE INDEX `ai_job_key` ON `ai_job` (`cache_key`);