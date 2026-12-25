CREATE TABLE `amendment_group` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`document_id` integer NOT NULL,
	`relation` text NOT NULL,
	`members` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`dissolved_at` integer,
	`dissolved_by` text,
	FOREIGN KEY (`document_id`) REFERENCES `document`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `resolution_state` (
	`document_id` integer PRIMARY KEY NOT NULL,
	`triggered_at` integer,
	`scrapped_at` integer,
	`scrapped_by` text,
	`scrapped_counts` text,
	`final_version` integer,
	`finalised_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `document`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `amendment` ADD `classification` text;--> statement-breakpoint
ALTER TABLE `amendment` ADD `classified_by` text;--> statement-breakpoint
ALTER TABLE `amendment` ADD `consolidated_into` integer;--> statement-breakpoint
ALTER TABLE `amendment` ADD `consolidated_text` text;--> statement-breakpoint
ALTER TABLE `amendment` ADD `vote` text;--> statement-breakpoint
ALTER TABLE `amendment` ADD `tally` text;--> statement-breakpoint
ALTER TABLE `amendment` ADD `decided_at` integer;--> statement-breakpoint
ALTER TABLE `amendment` ADD `decided_by` text;--> statement-breakpoint
ALTER TABLE `amendment` ADD `adopted_version` integer;--> statement-breakpoint
ALTER TABLE `amendment` ADD `affected_clause_id` text;--> statement-breakpoint
ALTER TABLE `document_version` ADD `kind` text DEFAULT 'verified' NOT NULL;--> statement-breakpoint
ALTER TABLE `document_version` ADD `amendment_id` integer;