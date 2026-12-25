-- What a delegation was told about a decision is part of the record.
CREATE TRIGGER `crisis_outcome_fixed` BEFORE UPDATE ON `crisis_outcome_release`
BEGIN SELECT RAISE(ABORT, 'a released outcome is not altered'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_outcome_keep` BEFORE DELETE ON `crisis_outcome_release`
BEGIN SELECT RAISE(ABORT, 'a released outcome is kept'); END;
