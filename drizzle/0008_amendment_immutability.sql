CREATE TRIGGER `amendment_outcome_fixed` BEFORE UPDATE OF `outcome`, `tally`, `decided_at`, `decided_by`, `adopted_version`, `affected_clause_id`, `consolidated_text`, `consolidated_into` ON `amendment`
WHEN OLD.`outcome` IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a decided amendment is not reopened'); END;
--> statement-breakpoint
CREATE TRIGGER `amendment_group_no_delete` BEFORE DELETE ON `amendment_group`
BEGIN SELECT RAISE(ABORT, 'groupings are dissolved, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `resolution_scrapped_fixed` BEFORE UPDATE OF `scrapped_at`, `scrapped_by`, `scrapped_counts` ON `resolution_state`
WHEN OLD.`scrapped_at` IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a scrapped resolution is not restored'); END;
--> statement-breakpoint
CREATE TRIGGER `resolution_state_no_delete` BEFORE DELETE ON `resolution_state`
BEGIN SELECT RAISE(ABORT, 'the record of a resolution is never deleted'); END;
