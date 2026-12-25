CREATE TRIGGER `crisis_attachment_fixed` BEFORE UPDATE ON `crisis_attachment`
BEGIN SELECT RAISE(ABORT, 'an attachment is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_attachment_keep` BEFORE DELETE ON `crisis_attachment`
BEGIN SELECT RAISE(ABORT, 'an attachment is kept with the record'); END;
