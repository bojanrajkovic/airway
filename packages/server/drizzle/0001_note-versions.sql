CREATE TABLE "notes"."note_versions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "notes"."note_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"note_id" bigint NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notes"."notes" DROP CONSTRAINT "notes_updated_together";--> statement-breakpoint
ALTER TABLE "notes"."notes" ADD COLUMN "updated_by_channel" text;--> statement-breakpoint
-- Only the web app could edit a note before this migration.
UPDATE "notes"."notes" SET "updated_by_channel" = 'web' WHERE "updated_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "notes"."note_versions" ADD CONSTRAINT "note_versions_note_id_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "notes"."notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes"."notes" ADD CONSTRAINT "notes_updated_by_channel" CHECK ("notes"."notes"."updated_by_channel" in ('web', 'mcp'));--> statement-breakpoint
ALTER TABLE "notes"."notes" ADD CONSTRAINT "notes_updated_together" CHECK (("notes"."notes"."updated_at" is null) = ("notes"."notes"."updated_by_email" is null)
        and ("notes"."notes"."updated_at" is null) = ("notes"."notes"."updated_by_name" is null)
        and ("notes"."notes"."updated_at" is null) = ("notes"."notes"."updated_by_channel" is null));