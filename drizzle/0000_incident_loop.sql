CREATE TABLE "deployments" (
	"id" text PRIMARY KEY NOT NULL,
	"project" text NOT NULL,
	"sha" text NOT NULL,
	"url" text NOT NULL,
	"deployedAt" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project" text NOT NULL,
	"fingerprint" text NOT NULL,
	"title" text NOT NULL,
	"startedAt" timestamp with time zone NOT NULL,
	"recordedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"resolvedAt" timestamp with time zone,
	"status" text DEFAULT 'queued' NOT NULL,
	"thread" text,
	"evidence" jsonb,
	"result" jsonb,
	"reportDeliveredAt" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "notifications_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"incidentId" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"sentAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_incidentId_incidents_id_fk" FOREIGN KEY ("incidentId") REFERENCES "public"."incidents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_fingerprint" ON "incidents" USING btree ("project","fingerprint");--> statement-breakpoint
CREATE INDEX "incidents_recent" ON "incidents" USING btree ("project","recordedAt");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_once" ON "notifications" USING btree ("incidentId","kind");