CREATE UNIQUE INDEX `vote_one_active` ON `vote` (substr(`status`, 1, 0)) WHERE `status` IN ('open', 'closed');
--> statement-breakpoint
CREATE TRIGGER `vote_no_delete` BEFORE DELETE ON `vote`
BEGIN SELECT RAISE(ABORT, 'a vote is cancelled, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `vote_electorate_fixed` BEFORE UPDATE OF `category`, `subject_ref`, `question`, `session_id`, `electorate`, `opened_by`, `opened_at` ON `vote`
BEGIN SELECT RAISE(ABORT, 'the electorate of a vote is fixed when it opens'); END;
--> statement-breakpoint
CREATE TRIGGER `vote_settled_fixed` BEFORE UPDATE ON `vote`
WHEN OLD.`status` IN ('confirmed', 'cancelled')
BEGIN SELECT RAISE(ABORT, 'a settled vote is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `vote_ballot_open_only` BEFORE INSERT ON `vote_ballot`
WHEN (SELECT `status` FROM `vote` WHERE `id` = NEW.`vote_id`) <> 'open'
BEGIN SELECT RAISE(ABORT, 'the ballot is closed'); END;
--> statement-breakpoint
CREATE TRIGGER `vote_ballot_fixed` BEFORE UPDATE ON `vote_ballot`
WHEN OLD.`source` = 'digital' OR (SELECT `status` FROM `vote` WHERE `id` = OLD.`vote_id`) <> 'open'
BEGIN SELECT RAISE(ABORT, 'that ballot cannot be changed'); END;
--> statement-breakpoint
CREATE TRIGGER `vote_ballot_keep` BEFORE DELETE ON `vote_ballot`
WHEN OLD.`source` = 'digital' OR (SELECT `status` FROM `vote` WHERE `id` = OLD.`vote_id`) <> 'open'
BEGIN SELECT RAISE(ABORT, 'that ballot cannot be removed'); END;
--> statement-breakpoint
CREATE TRIGGER `resolution_disposition_fixed` BEFORE UPDATE OF `disposition`, `disposed_at`, `disposed_by` ON `resolution_state`
WHEN OLD.`disposition` IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a disposition is not changed'); END;
