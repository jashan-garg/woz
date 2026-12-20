CREATE TABLE "project_incident_sources" (
	"projectId" uuid PRIMARY KEY NOT NULL,
	"revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	"repository" text,
	"environment" text,
	"service" text,
	"github" text,
	"grafana" text
);
--> statement-breakpoint
ALTER TABLE "project_slack_alerts" ADD COLUMN "sourcesRevision" uuid;--> statement-breakpoint
ALTER TABLE "project_slack_alerts" ADD COLUMN "investigationStatus" text;--> statement-breakpoint
ALTER TABLE "project_slack_alerts" ADD COLUMN "evidence" jsonb;--> statement-breakpoint
ALTER TABLE "project_slack_alerts" ADD COLUMN "result" jsonb;--> statement-breakpoint
ALTER TABLE "project_slack_alerts" ADD COLUMN "reportDeliveredAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_incident_sources" ADD CONSTRAINT "project_incident_sources_projectId_user_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."user_projects"("id") ON DELETE cascade ON UPDATE no action;