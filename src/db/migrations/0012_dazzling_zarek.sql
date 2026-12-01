ALTER TABLE "chats" ADD COLUMN "request_status" text DEFAULT 'accepted' NOT NULL;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN "requester_id" uuid;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_requester_id_users_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chats_request_status_requester_idx" ON "chats" USING btree ("request_status","requester_id");--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_request_status_check" CHECK ("chats"."request_status" in ('pending', 'accepted', 'declined'));
--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_pending_requester_check" CHECK ("chats"."request_status" <> 'pending' OR "chats"."requester_id" IS NOT NULL);
--> statement-breakpoint
UPDATE "videos"
SET "moderation_status" = 'approved'
WHERE "moderation_status" = 'pending'
  AND NOT EXISTS (
    SELECT 1
    FROM "moderation_records"
    WHERE "moderation_records"."target_type" = 'video'
      AND "moderation_records"."target_id" = "videos"."id"
      AND "moderation_records"."reason" = 'flagged_text_review'
      AND "moderation_records"."status" = 'pending'
  );--> statement-breakpoint
UPDATE "comments" SET "moderation_status" = 'approved' WHERE "moderation_status" = 'pending';--> statement-breakpoint
UPDATE "stories" SET "moderation_status" = 'approved' WHERE "moderation_status" = 'pending';--> statement-breakpoint
UPDATE "story_replies" SET "moderation_status" = 'approved' WHERE "moderation_status" = 'pending';--> statement-breakpoint
UPDATE "messages" SET "moderation_status" = 'approved' WHERE "moderation_status" = 'pending';--> statement-breakpoint
UPDATE "users" SET "profile_moderation_status" = 'approved' WHERE "profile_moderation_status" = 'pending';--> statement-breakpoint
UPDATE "moderation_records"
SET "status" = 'approved', "updated_at" = now()
WHERE "status" = 'pending'
  AND (
    "target_type" <> 'video'
    OR "reason" IS DISTINCT FROM 'flagged_text_review'
  );