CREATE TABLE `crisis_draft_step` (
	`instance_id` integer NOT NULL,
	`changeset_id` text NOT NULL,
	`seq` integer NOT NULL,
	`entity_id` text NOT NULL,
	`before` text,
	PRIMARY KEY(`instance_id`, `changeset_id`, `seq`),
	FOREIGN KEY (`instance_id`) REFERENCES `crisis_instance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instance_id`,`changeset_id`) REFERENCES `crisis_changeset`(`instance_id`,`id`) ON UPDATE no action ON DELETE no action
);
