CREATE TABLE `crisis_document_event` (
	`instance_id` integer NOT NULL,
	`document_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`version` integer NOT NULL,
	`delegation_id` integer,
	`reason` text DEFAULT '' NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `document_id`, `seq`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_intel_share` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`entity_id` text NOT NULL,
	`from_delegation_id` integer NOT NULL,
	`to_delegation_id` integer NOT NULL,
	`snapshot` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`entity_id`) REFERENCES `crisis_entity`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crisis_share_once` ON `crisis_intel_share` (`instance_id`,`entity_id`,`from_delegation_id`,`to_delegation_id`,`snapshot`);--> statement-breakpoint
CREATE TABLE `crisis_release` (
	`instance_id` integer NOT NULL,
	`document_id` text NOT NULL,
	`version` integer NOT NULL,
	`entity_id` text NOT NULL,
	PRIMARY KEY(`instance_id`, `entity_id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`,`version`) REFERENCES `crisis_document_version`(`instance_id`,`document_id`,`number`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`entity_id`) REFERENCES `crisis_entity`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_response` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`document_id` text NOT NULL,
	`from_name` text NOT NULL,
	`body` text NOT NULL,
	`responded_by` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `crisis_attachment` ADD `delegation_id` integer REFERENCES delegation(id);--> statement-breakpoint
ALTER TABLE `crisis_document` ADD `submitted_version` integer;--> statement-breakpoint
ALTER TABLE `crisis_document_version` ADD `meta` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `crisis_signature` ADD `content_hash` text DEFAULT '' NOT NULL;