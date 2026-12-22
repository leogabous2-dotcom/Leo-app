CREATE TYPE "public"."quick_capture_status" AS ENUM('inbox', 'converted', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."team_pulse_mood" AS ENUM('calm', 'normal', 'busy');--> statement-breakpoint
CREATE TABLE "contact_trend_counts" (
	"trend_id" uuid NOT NULL,
	"week_start" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "contact_trend_counts_trend_id_week_start_pk" PRIMARY KEY("trend_id","week_start"),
	CONSTRAINT "contact_trend_counts_count_check" CHECK ("contact_trend_counts"."count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contact_trends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"label" text NOT NULL,
	"work_area_id" uuid,
	"archived" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "escalation_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"area" text NOT NULL,
	"contact" text NOT NULL,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quick_captures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"text" text NOT NULL,
	"status" "quick_capture_status" DEFAULT 'inbox' NOT NULL,
	"converted_to_type" text,
	"converted_to_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quick_captures_converted_to_type_check" CHECK ("quick_captures"."converted_to_type" in ('reminder', 'task', 'note'))
);
--> statement-breakpoint
CREATE TABLE "team_pulses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"date" text NOT NULL,
	"mood" "team_pulse_mood" NOT NULL,
	"note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_pulses_owner_id_date_key" UNIQUE("owner_id","date")
);
--> statement-breakpoint
ALTER TABLE "contact_trend_counts" ADD CONSTRAINT "contact_trend_counts_trend_id_contact_trends_id_fk" FOREIGN KEY ("trend_id") REFERENCES "public"."contact_trends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_trends" ADD CONSTRAINT "contact_trends_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_trends" ADD CONSTRAINT "contact_trends_work_area_id_work_areas_id_fk" FOREIGN KEY ("work_area_id") REFERENCES "public"."work_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escalation_contacts" ADD CONSTRAINT "escalation_contacts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_captures" ADD CONSTRAINT "quick_captures_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_pulses" ADD CONSTRAINT "team_pulses_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contact_trends_owner_id_idx" ON "contact_trends" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "escalation_contacts_owner_id_idx" ON "escalation_contacts" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "quick_captures_owner_id_status_idx" ON "quick_captures" USING btree ("owner_id","status");