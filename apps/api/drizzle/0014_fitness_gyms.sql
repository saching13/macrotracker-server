CREATE TABLE "app"."fit_gyms" (
	"id" text NOT NULL,
	"name" text NOT NULL,
	"unit" text DEFAULT 'kg' NOT NULL,
	"bars" jsonb NOT NULL,
	"plates" jsonb NOT NULL,
	"dumbbells" jsonb NOT NULL,
	"kettlebells" jsonb NOT NULL,
	"machines" jsonb NOT NULL,
	"notes" text,
	"user_id" uuid NOT NULL,
	"rev" bigint NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_by_device" uuid,
	"schema_version" integer NOT NULL,
	CONSTRAINT "fit_gyms_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."fit_gyms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."fit_settings" ADD COLUMN "active_gym_id" text;--> statement-breakpoint
ALTER TABLE "app"."fit_workouts" ADD COLUMN "gym_id" text;--> statement-breakpoint
ALTER TABLE "app"."fit_gyms" ADD CONSTRAINT "fit_gyms_user_id_app_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."app_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fit_gyms_rev_idx" ON "app"."fit_gyms" USING btree ("user_id","rev");--> statement-breakpoint
CREATE POLICY "fit_gyms_owner" ON "app"."fit_gyms" AS PERMISSIVE FOR ALL TO public USING ("app"."fit_gyms"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app"."fit_gyms"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);