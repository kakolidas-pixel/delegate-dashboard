CREATE TABLE `crisis_notice_read` (
	`instance_id` integer NOT NULL,
	`delegation_id` integer NOT NULL,
	`key` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `delegation_id`, `key`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_outcome_release` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`document_id` text NOT NULL,
	`version` integer NOT NULL,
	`outcome` text NOT NULL,
	`progress` text NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`released_by` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`,`version`) REFERENCES `crisis_document_version`(`instance_id`,`document_id`,`number`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `crisis_outcome_document` ON `crisis_outcome_release` (`instance_id`,`document_id`);