CREATE TABLE `crisis_package` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`changeset_id` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`published_by` text,
	`published_at` integer,
	`world_revision` integer,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`changeset_id`) REFERENCES `crisis_changeset`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crisis_package_draft_own` ON `crisis_package` (`instance_id`,`changeset_id`);--> statement-breakpoint
CREATE TABLE `crisis_package_draft` (
	`instance_id` integer NOT NULL,
	`package_id` text NOT NULL,
	`changeset_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `changeset_id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`package_id`) REFERENCES `crisis_package`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`changeset_id`) REFERENCES `crisis_changeset`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_package_response` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`package_id` text NOT NULL,
	`document_id` text NOT NULL,
	`from_name` text NOT NULL,
	`body` text NOT NULL,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`package_id`) REFERENCES `crisis_package`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_schedule` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`package_id` text NOT NULL,
	`title` text NOT NULL,
	`trigger` text NOT NULL,
	`at` integer,
	`condition` text DEFAULT '' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`approved_hash` text,
	`approved_by` integer,
	`approved_at` integer,
	`acknowledged` text DEFAULT '[]' NOT NULL,
	`event_entity_id` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`settled_at` integer,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `eb_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`package_id`) REFERENCES `crisis_package`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crisis_schedule_open` ON `crisis_schedule` (`instance_id`,`package_id`) WHERE status in ('scheduled', 'review');