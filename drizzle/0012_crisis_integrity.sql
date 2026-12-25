CREATE TRIGGER `crisis_revision_no_update` BEFORE UPDATE ON `crisis_revision`
BEGIN SELECT RAISE(ABORT, 'crisis history is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_revision_no_delete` BEFORE DELETE ON `crisis_revision`
BEGIN SELECT RAISE(ABORT, 'crisis history is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_snapshot_fixed` BEFORE UPDATE OF `initial_snapshot`, `snapshot_hash`, `scenario_id`, `mode`, `activated_by`, `activated_at` ON `crisis_instance`
BEGIN SELECT RAISE(ABORT, 'the initial snapshot of a crisis is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_instance_keep` BEFORE DELETE ON `crisis_instance`
BEGIN SELECT RAISE(ABORT, 'a crisis record is not deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_concluded_fixed` BEFORE UPDATE ON `crisis_instance`
WHEN OLD.`status` = 'concluded'
BEGIN SELECT RAISE(ABORT, 'a concluded crisis is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_entity_closed_insert` BEFORE INSERT ON `crisis_entity`
WHEN (SELECT `status` FROM `crisis_instance` WHERE `id` = NEW.`instance_id`) = 'concluded'
BEGIN SELECT RAISE(ABORT, 'a concluded crisis is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_entity_closed_update` BEFORE UPDATE ON `crisis_entity`
WHEN (SELECT `status` FROM `crisis_instance` WHERE `id` = NEW.`instance_id`) = 'concluded'
BEGIN SELECT RAISE(ABORT, 'a concluded crisis is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_entity_keep` BEFORE DELETE ON `crisis_entity`
BEGIN SELECT RAISE(ABORT, 'a crisis object is retired, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_entity_identity` BEFORE UPDATE OF `instance_id`, `id`, `kind` ON `crisis_entity`
BEGIN SELECT RAISE(ABORT, 'the identity of a crisis object is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_changeset_settled` BEFORE UPDATE ON `crisis_changeset`
WHEN OLD.`status` <> 'draft'
BEGIN SELECT RAISE(ABORT, 'a committed or discarded draft is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_changeset_keep` BEFORE DELETE ON `crisis_changeset`
BEGIN SELECT RAISE(ABORT, 'a draft is discarded, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_change_settled_insert` BEFORE INSERT ON `crisis_change`
WHEN (SELECT `status` FROM `crisis_changeset` WHERE `instance_id` = NEW.`instance_id` AND `id` = NEW.`changeset_id`) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'a committed or discarded draft is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_change_settled_update` BEFORE UPDATE ON `crisis_change`
WHEN (SELECT `status` FROM `crisis_changeset` WHERE `instance_id` = OLD.`instance_id` AND `id` = OLD.`changeset_id`) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'a committed or discarded draft is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_change_settled_delete` BEFORE DELETE ON `crisis_change`
WHEN (SELECT `status` FROM `crisis_changeset` WHERE `instance_id` = OLD.`instance_id` AND `id` = OLD.`changeset_id`) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'a committed or discarded draft is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_document_author_fixed` BEFORE UPDATE OF `instance_id`, `id`, `type`, `delegation_id` ON `crisis_document`
BEGIN SELECT RAISE(ABORT, 'the author of a crisis document is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_document_keep` BEFORE DELETE ON `crisis_document`
BEGIN SELECT RAISE(ABORT, 'a crisis document is withdrawn, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_version_sealed` BEFORE UPDATE ON `crisis_document_version`
WHEN OLD.`sealed` = 1
BEGIN SELECT RAISE(ABORT, 'a sealed version is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_version_keep` BEFORE DELETE ON `crisis_document_version`
BEGIN SELECT RAISE(ABORT, 'document history is kept'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_signature_sealed_only` BEFORE INSERT ON `crisis_signature`
WHEN coalesce((SELECT `sealed` FROM `crisis_document_version` WHERE `instance_id` = NEW.`instance_id` AND `document_id` = NEW.`document_id` AND `number` = NEW.`version`), 0) <> 1
BEGIN SELECT RAISE(ABORT, 'only a sealed version can be signed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_signature_no_update` BEFORE UPDATE ON `crisis_signature`
BEGIN SELECT RAISE(ABORT, 'a signature is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_signature_no_delete` BEFORE DELETE ON `crisis_signature`
BEGIN SELECT RAISE(ABORT, 'a signature is not removed'); END;
