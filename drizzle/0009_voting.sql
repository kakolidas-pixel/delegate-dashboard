CREATE TABLE `vote` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`category` text NOT NULL,
	`subject_ref` text NOT NULL,
	`question` text NOT NULL,
	`session_id` integer NOT NULL,
	`method` text NOT NULL,
	`visibility` text DEFAULT 'board' NOT NULL,
	`electorate` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`tally` text,
	`passed` integer,
	`quorate_at_close` integer,
	`opened_by` text NOT NULL,
	`opened_at` integer NOT NULL,
	`closed_by` text,
	`closed_at` integer,
	`confirmed_by` text,
	`confirmed_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `vote_subject` ON `vote` (`category`,`subject_ref`);--> statement-breakpoint
CREATE TABLE `vote_ballot` (
	`vote_id` integer NOT NULL,
	`delegation_id` integer NOT NULL,
	`choice` text NOT NULL,
	`source` text NOT NULL,
	`cast_at` integer NOT NULL,
	PRIMARY KEY(`vote_id`, `delegation_id`),
	FOREIGN KEY (`vote_id`) REFERENCES `vote`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `resolution_state` ADD `disposition` text;--> statement-breakpoint
ALTER TABLE `resolution_state` ADD `disposed_at` integer;--> statement-breakpoint
ALTER TABLE `resolution_state` ADD `disposed_by` text;