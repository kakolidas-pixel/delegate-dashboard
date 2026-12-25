CREATE TRIGGER `crisis_document_event_no_update` BEFORE UPDATE ON `crisis_document_event`
BEGIN SELECT RAISE(ABORT, 'the history of a document is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_document_event_no_delete` BEFORE DELETE ON `crisis_document_event`
BEGIN SELECT RAISE(ABORT, 'the history of a document is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_response_no_update` BEFORE UPDATE ON `crisis_response`
BEGIN SELECT RAISE(ABORT, 'a sent response is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_response_no_delete` BEFORE DELETE ON `crisis_response`
BEGIN SELECT RAISE(ABORT, 'a sent response is kept'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_release_no_update` BEFORE UPDATE ON `crisis_release`
BEGIN SELECT RAISE(ABORT, 'the source of a publication is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_release_no_delete` BEFORE DELETE ON `crisis_release`
BEGIN SELECT RAISE(ABORT, 'the source of a publication is kept'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_intel_share_no_update` BEFORE UPDATE ON `crisis_intel_share`
BEGIN SELECT RAISE(ABORT, 'what was shared is not changed'); END;
--> statement-breakpoint
CREATE TRIGGER `crisis_intel_share_no_delete` BEFORE DELETE ON `crisis_intel_share`
BEGIN SELECT RAISE(ABORT, 'what was shared is kept'); END;
