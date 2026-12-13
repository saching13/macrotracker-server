ALTER TABLE "app"."sync_receipts" ADD COLUMN "domain" text DEFAULT 'macro' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."sync_receipts" DROP CONSTRAINT "sync_receipts_user_id_change_id_pk";--> statement-breakpoint
ALTER TABLE "app"."sync_receipts" ADD CONSTRAINT "sync_receipts_user_id_domain_change_id_pk" PRIMARY KEY("user_id","domain","change_id");
