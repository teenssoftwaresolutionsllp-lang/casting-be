ALTER TABLE "story_replies" ADD COLUMN "moderation_status" text DEFAULT 'approved' NOT NULL;--> statement-breakpoint
CREATE INDEX "content_reports_reporter_created_at_idx" ON "content_reports" USING btree ("reporter_id","created_at");--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_moderation_status_check" CHECK ("comments"."moderation_status" in ('pending', 'approved', 'removed'));--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_moderation_status_check" CHECK ("messages"."moderation_status" in ('pending', 'approved', 'removed'));--> statement-breakpoint
ALTER TABLE "moderation_records" ADD CONSTRAINT "moderation_records_target_type_check" CHECK ("moderation_records"."target_type" in ('profile', 'video', 'comment', 'story', 'message', 'story_reply'));--> statement-breakpoint
ALTER TABLE "stories" ADD CONSTRAINT "stories_moderation_status_check" CHECK ("stories"."moderation_status" in ('pending', 'approved', 'removed'));--> statement-breakpoint
ALTER TABLE "story_replies" ADD CONSTRAINT "story_replies_moderation_status_check" CHECK ("story_replies"."moderation_status" in ('pending', 'approved', 'removed'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_account_status_check" CHECK ("users"."account_status" in ('active', 'suspended', 'banned'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_profile_moderation_status_check" CHECK ("users"."profile_moderation_status" in ('pending', 'approved', 'removed'));--> statement-breakpoint
ALTER TABLE "videos" ADD CONSTRAINT "videos_moderation_status_check" CHECK ("videos"."moderation_status" in ('pending', 'approved', 'removed'));