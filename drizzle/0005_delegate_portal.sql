CREATE TABLE `amendment` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`document_id` integer NOT NULL,
	`number` integer NOT NULL,
	`delegation_id` integer NOT NULL,
	`base_version` integer NOT NULL,
	`operation` text NOT NULL,
	`target_id` text NOT NULL,
	`target_path` text NOT NULL,
	`range_start` integer,
	`range_end` integer,
	`position` text,
	`original_text` text NOT NULL,
	`proposed_text` text NOT NULL,
	`justification` text NOT NULL,
	`submitted_at` integer NOT NULL,
	`request_key` text NOT NULL,
	`status` text DEFAULT 'submitted' NOT NULL,
	`consideration` integer,
	`outcome` text,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `document`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `amendment_document_number` ON `amendment` (`document_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `amendment_request` ON `amendment` (`delegation_id`,`request_key`);--> statement-breakpoint
CREATE TABLE `amendment_window` (
	`document_id` integer PRIMARY KEY NOT NULL,
	`opened_at` integer NOT NULL,
	`deadline` integer NOT NULL,
	`closed_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `document`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `__new_document` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`committee_id` integer NOT NULL,
	`agenda_id` integer NOT NULL,
	`number` integer NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`storage_key` text NOT NULL,
	`original_name` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`uploaded_by` integer,
	`submitted_by` integer,
	`uploaded_at` integer NOT NULL,
	`page_count` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`draft` text,
	`warnings` text,
	`correction_reason` text,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`committee_id`) REFERENCES `committee`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`agenda_id`) REFERENCES `agenda`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploaded_by`) REFERENCES `eb_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`submitted_by`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action,
	CHECK ((`uploaded_by` IS NULL) <> (`submitted_by` IS NULL))
);
--> statement-breakpoint
INSERT INTO `__new_document`("id", "committee_id", "agenda_id", "number", "status", "storage_key", "original_name", "size_bytes", "sha256", "uploaded_by", "submitted_by", "uploaded_at", "page_count", "attempts", "error", "draft", "warnings", "correction_reason", "revision") SELECT "id", "committee_id", "agenda_id", "number", "status", "storage_key", "original_name", "size_bytes", "sha256", "uploaded_by", NULL, "uploaded_at", "page_count", "attempts", "error", "draft", "warnings", "correction_reason", "revision" FROM `document`;--> statement-breakpoint
DROP TABLE `document`;--> statement-breakpoint
ALTER TABLE `__new_document` RENAME TO `document`;--> statement-breakpoint
CREATE UNIQUE INDEX `document_storage_key_unique` ON `document` (`storage_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `document_agenda_number` ON `document` (`agenda_id`,`number`);--> statement-breakpoint
CREATE INDEX `document_status` ON `document` (`status`);
--> statement-breakpoint
CREATE TRIGGER `document_original_fixed` BEFORE UPDATE OF `storage_key`, `original_name`, `size_bytes`, `sha256`, `uploaded_by`, `submitted_by`, `uploaded_at`, `agenda_id`, `number` ON `document`
BEGIN SELECT RAISE(ABORT, 'the submitted original is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `document_no_delete` BEFORE DELETE ON `document`
BEGIN SELECT RAISE(ABORT, 'documents are withdrawn, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `amendment_original_fixed` BEFORE UPDATE OF `document_id`, `number`, `delegation_id`, `base_version`, `operation`, `target_id`, `target_path`, `range_start`, `range_end`, `position`, `original_text`, `proposed_text`, `justification`, `submitted_at`, `request_key` ON `amendment`
BEGIN SELECT RAISE(ABORT, 'a submitted amendment is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `amendment_no_delete` BEFORE DELETE ON `amendment`
BEGIN SELECT RAISE(ABORT, 'amendments are declined, never deleted'); END;
