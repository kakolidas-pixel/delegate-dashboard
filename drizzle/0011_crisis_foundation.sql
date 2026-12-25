CREATE TABLE `crisis_adjudication_document` (
	`instance_id` integer NOT NULL,
	`adjudication_id` text NOT NULL,
	`document_id` text NOT NULL,
	PRIMARY KEY(`instance_id`, `adjudication_id`, `document_id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`adjudication_id`) REFERENCES `crisis_entity`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_change` (
	`instance_id` integer NOT NULL,
	`changeset_id` text NOT NULL,
	`entity_id` text NOT NULL,
	`position` integer NOT NULL,
	`op` text NOT NULL,
	`kind` text NOT NULL,
	`delegation_id` integer,
	`base_revision` integer,
	`data` text NOT NULL,
	`disclosure` text NOT NULL,
	PRIMARY KEY(`instance_id`, `changeset_id`, `entity_id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`changeset_id`) REFERENCES `crisis_changeset`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_changeset` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`basis` text NOT NULL,
	`basis_entity_id` text,
	`reason` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`committed_by` text,
	`committed_at` integer,
	`world_revision` integer,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_channel` (
	`instance_id` integer NOT NULL,
	`channel` text NOT NULL,
	`open` integer DEFAULT false NOT NULL,
	`deadline` integer,
	`remaining` integer,
	PRIMARY KEY(`instance_id`, `channel`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_document` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`type` text NOT NULL,
	`delegation_id` integer NOT NULL,
	`attribution` text DEFAULT 'attributed' NOT NULL,
	`pseudonym` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`submitted_at` integer,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `crisis_document_author` ON `crisis_document` (`instance_id`,`delegation_id`);--> statement-breakpoint
CREATE TABLE `crisis_document_version` (
	`instance_id` integer NOT NULL,
	`document_id` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`saved_at` integer NOT NULL,
	`sealed` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`instance_id`, `document_id`, `number`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`) REFERENCES `crisis_document`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_entity` (
	`instance_id` integer NOT NULL,
	`id` text NOT NULL,
	`kind` text NOT NULL,
	`delegation_id` integer,
	`data` text NOT NULL,
	`disclosure` text DEFAULT '[]' NOT NULL,
	`revision` integer NOT NULL,
	`retired_at` integer,
	PRIMARY KEY(`instance_id`, `id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `crisis_entity_kind` ON `crisis_entity` (`instance_id`,`kind`);--> statement-breakpoint
CREATE UNIQUE INDEX `crisis_one_profile` ON `crisis_entity` (`instance_id`,`delegation_id`) WHERE kind = 'national_profile' and retired_at is null;--> statement-breakpoint
CREATE TABLE `crisis_instance` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scenario_id` text NOT NULL,
	`mode` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`world_revision` integer DEFAULT 0 NOT NULL,
	`internet` text DEFAULT 'unstated' NOT NULL,
	`sim_time` integer NOT NULL,
	`sim_anchor` integer NOT NULL,
	`sim_rate` real DEFAULT 1 NOT NULL,
	`sim_running` integer DEFAULT false NOT NULL,
	`sim_resume` integer DEFAULT false NOT NULL,
	`initial_snapshot` text NOT NULL,
	`snapshot_hash` text NOT NULL,
	`activated_by` integer NOT NULL,
	`activated_at` integer NOT NULL,
	`concluded_at` integer,
	FOREIGN KEY (`scenario_id`) REFERENCES `crisis_scenario`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`activated_by`) REFERENCES `eb_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crisis_one_live` ON `crisis_instance` (`mode`) WHERE mode = 'live' and status <> 'concluded';--> statement-breakpoint
CREATE TABLE `crisis_link` (
	`instance_id` integer NOT NULL,
	`from_id` text NOT NULL,
	`to_id` text NOT NULL,
	`relation` text NOT NULL,
	PRIMARY KEY(`instance_id`, `from_id`, `to_id`, `relation`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`from_id`) REFERENCES `crisis_entity`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`to_id`) REFERENCES `crisis_entity`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `crisis_link_to` ON `crisis_link` (`instance_id`,`to_id`);--> statement-breakpoint
CREATE TABLE `crisis_revision` (
	`instance_id` integer NOT NULL,
	`entity_id` text NOT NULL,
	`revision` integer NOT NULL,
	`changeset_id` text NOT NULL,
	`world_revision` integer NOT NULL,
	`kind` text NOT NULL,
	`delegation_id` integer,
	`data` text NOT NULL,
	`disclosure` text NOT NULL,
	`retired` integer NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `entity_id`, `revision`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`entity_id`) REFERENCES `crisis_entity`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`changeset_id`) REFERENCES `crisis_changeset`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_scenario` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `crisis_scenario_item` (
	`scenario_id` text NOT NULL,
	`id` text NOT NULL,
	`kind` text NOT NULL,
	`delegation_id` integer,
	`data` text NOT NULL,
	`disclosure` text DEFAULT '[]' NOT NULL,
	PRIMARY KEY(`scenario_id`, `id`),
	FOREIGN KEY (`scenario_id`) REFERENCES `crisis_scenario`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `crisis_signature` (
	`instance_id` integer NOT NULL,
	`document_id` text NOT NULL,
	`version` integer NOT NULL,
	`delegation_id` integer NOT NULL,
	`consented_at` integer NOT NULL,
	PRIMARY KEY(`instance_id`, `document_id`, `version`, `delegation_id`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delegation_id`) REFERENCES `delegation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`document_id`,`version`) REFERENCES `crisis_document_version`(`instance_id`,`document_id`,`number`) ON UPDATE no action ON DELETE no action
);
