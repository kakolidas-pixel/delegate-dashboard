CREATE TABLE `agenda_proceedings` (
	`agenda_id` integer PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`agenda_id`) REFERENCES `agenda`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `attendance` (
	`session_id` integer NOT NULL,
	`delegation_id` integer NOT NULL,
	`status` text NOT NULL,
	`late` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`session_id`, `delegation_id`),
	FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `committee` ADD `current_session_id` integer;--> statement-breakpoint
ALTER TABLE `delegation` ADD `voting` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `delegation` ADD `position` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `delegation` ADD `removed_at` integer;