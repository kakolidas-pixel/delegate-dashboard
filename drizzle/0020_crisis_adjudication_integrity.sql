CREATE TRIGGER `crisis_case_keep` BEFORE DELETE ON `crisis_case`
BEGIN SELECT RAISE(ABORT, 'an adjudication file is kept'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_case_note_no_update` BEFORE UPDATE ON `crisis_case_note`
BEGIN SELECT RAISE(ABORT, 'a note is not altered'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_case_note_no_delete` BEFORE DELETE ON `crisis_case_note`
BEGIN SELECT RAISE(ABORT, 'a note is kept'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_clarification_settled` BEFORE UPDATE ON `crisis_clarification`
WHEN NEW.question <> OLD.question OR NEW.document_id <> OLD.document_id OR NEW.version <> OLD.version OR NEW.asked_at <> OLD.asked_at
  OR OLD.answered_at IS NOT NULL OR OLD.cancelled_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a clarification is answered or cancelled once, and not rewritten'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_clarification_no_delete` BEFORE DELETE ON `crisis_clarification`
BEGIN SELECT RAISE(ABORT, 'a clarification is kept'); END;
