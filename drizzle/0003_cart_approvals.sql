CREATE TABLE "cart_budget_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"profile_revision" integer NOT NULL,
	"input" jsonb NOT NULL,
	"total_paise" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cart_edit_receipts" (
	"user_id" uuid NOT NULL,
	"request_id" text NOT NULL,
	"input" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	CONSTRAINT "cart_edit_receipts_owner_key" UNIQUE("user_id","request_id")
);
--> statement-breakpoint
ALTER TABLE "cart_budget_approvals" ADD CONSTRAINT "cart_budget_approvals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_edit_receipts" ADD CONSTRAINT "cart_edit_receipts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cart_budget_approvals_user_idx" ON "cart_budget_approvals" USING btree ("user_id");