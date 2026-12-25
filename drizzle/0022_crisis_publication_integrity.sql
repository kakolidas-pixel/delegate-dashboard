CREATE TRIGGER `crisis_package_settled` BEFORE UPDATE ON `crisis_package`
WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'a published or discarded package is not altered'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_package_keep` BEFORE DELETE ON `crisis_package`
BEGIN SELECT RAISE(ABORT, 'a publication package is kept'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_package_draft_insert` BEFORE INSERT ON `crisis_package_draft`
WHEN (SELECT status FROM crisis_package WHERE instance_id = NEW.instance_id AND id = NEW.package_id) = 'published'
BEGIN SELECT RAISE(ABORT, 'the contents of a published package are fixed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_package_draft_update` BEFORE UPDATE ON `crisis_package_draft`
WHEN (SELECT status FROM crisis_package WHERE instance_id = OLD.instance_id AND id = OLD.package_id) = 'published'
BEGIN SELECT RAISE(ABORT, 'the contents of a published package are fixed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_package_draft_delete` BEFORE DELETE ON `crisis_package_draft`
WHEN (SELECT status FROM crisis_package WHERE instance_id = OLD.instance_id AND id = OLD.package_id) = 'published'
BEGIN SELECT RAISE(ABORT, 'the contents of a published package are fixed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_package_response_insert` BEFORE INSERT ON `crisis_package_response`
WHEN (SELECT status FROM crisis_package WHERE instance_id = NEW.instance_id AND id = NEW.package_id) = 'published'
BEGIN SELECT RAISE(ABORT, 'the contents of a published package are fixed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_package_response_update` BEFORE UPDATE ON `crisis_package_response`
WHEN (SELECT status FROM crisis_package WHERE instance_id = OLD.instance_id AND id = OLD.package_id) = 'published'
BEGIN SELECT RAISE(ABORT, 'the contents of a published package are fixed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_package_response_delete` BEFORE DELETE ON `crisis_package_response`
WHEN (SELECT status FROM crisis_package WHERE instance_id = OLD.instance_id AND id = OLD.package_id) = 'published'
BEGIN SELECT RAISE(ABORT, 'the contents of a published package are fixed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_schedule_published` BEFORE UPDATE ON `crisis_schedule`
WHEN OLD.status = 'published'
BEGIN SELECT RAISE(ABORT, 'a publication which has happened is not rescheduled'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_schedule_keep` BEFORE DELETE ON `crisis_schedule`
BEGIN SELECT RAISE(ABORT, 'a scheduled event is kept'); END;
