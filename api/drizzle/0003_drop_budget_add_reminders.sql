CREATE TYPE "public"."item_tag" AS ENUM('general', 'escalation', 'callback', 'one_on_one', 'coaching', 'feedback', 'absence', 'handover');--> statement-breakpoint
CREATE TYPE "public"."reminder_repeat" AS ENUM('none', 'daily', 'weekly', 'monthly');--> statement-breakpoint
CREATE TABLE "reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"employee_id" uuid,
	"title" text NOT NULL,
	"note" text,
	"remind_at" timestamp with time zone NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"repeat" "reminder_repeat" DEFAULT 'none' NOT NULL,
	"tag" "item_tag" DEFAULT 'general' NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP TABLE "budgets" CASCADE;--> statement-breakpoint
DROP TABLE "categories" CASCADE;--> statement-breakpoint
DROP TABLE "transactions" CASCADE;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "tag" "item_tag" DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reminders_owner_id_done_remind_at_idx" ON "reminders" USING btree ("owner_id","done","remind_at");--> statement-breakpoint
CREATE INDEX "reminders_employee_id_idx" ON "reminders" USING btree ("employee_id");--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "currency";--> statement-breakpoint
DROP TYPE "public"."txn_kind";