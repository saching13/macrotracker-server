CREATE TABLE "app"."fit_import_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"data" jsonb,
	"mappings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"preview" jsonb,
	"progress" jsonb,
	"result" jsonb,
	"error" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"committed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "app"."fit_import_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."fit_import_jobs" ADD CONSTRAINT "fit_import_jobs_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fit_import_jobs_user_idx" ON "app"."fit_import_jobs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE POLICY "fit_import_jobs_owner" ON "app"."fit_import_jobs" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_import_jobs"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_import_jobs"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);