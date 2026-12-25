CREATE TRIGGER `document_original_fixed` BEFORE UPDATE OF `storage_key`, `original_name`, `size_bytes`, `sha256`, `uploaded_by`, `uploaded_at`, `agenda_id`, `number` ON `document`
BEGIN SELECT RAISE(ABORT, 'the submitted original is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `document_no_delete` BEFORE DELETE ON `document`
BEGIN SELECT RAISE(ABORT, 'documents are withdrawn, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `document_extraction_no_update` BEFORE UPDATE ON `document_extraction`
BEGIN SELECT RAISE(ABORT, 'extractions are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `document_extraction_no_delete` BEFORE DELETE ON `document_extraction`
BEGIN SELECT RAISE(ABORT, 'extractions are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `document_version_no_update` BEFORE UPDATE ON `document_version`
BEGIN SELECT RAISE(ABORT, 'verified versions are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `document_version_no_delete` BEFORE DELETE ON `document_version`
BEGIN SELECT RAISE(ABORT, 'verified versions are immutable'); END;
