-- Two share requests at the same time could leave two links active. The newest one stays, as the owner was shown it last.
LOCK TABLE "plan_share" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
UPDATE "plan_share" SET "revoked_at" = now() WHERE "revoked_at" IS NULL AND "id" NOT IN (
	SELECT DISTINCT ON ("plan_id") "id" FROM "plan_share" WHERE "revoked_at" IS NULL ORDER BY "plan_id", "created_at" DESC, "id" DESC
);--> statement-breakpoint
DROP INDEX "calendar_source_last_fetched_at_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "plan_share_active_idx" ON "plan_share" USING btree ("plan_id") WHERE revoked_at is null;--> statement-breakpoint
CREATE INDEX "calendar_source_last_fetched_at_idx" ON "calendar_source" USING btree ("last_fetched_at" NULLS FIRST,"id");