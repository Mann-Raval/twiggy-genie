CREATE TABLE "genie_conversations" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"messages" jsonb NOT NULL,
	"pending" jsonb
);
--> statement-breakpoint
ALTER TABLE "genie_conversations" ADD CONSTRAINT "genie_conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;