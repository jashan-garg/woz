CREATE TABLE "project_slack_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"linkId" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"title" text NOT NULL,
	"startedAt" timestamp with time zone NOT NULL,
	"resolvedAt" timestamp with time zone,
	"slackTs" text,
	"resolutionSentAt" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "project_slack_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"projectId" uuid NOT NULL,
	"teamId" text NOT NULL,
	"appId" text NOT NULL,
	"botUserId" text NOT NULL,
	"channelId" text NOT NULL,
	"channelName" text NOT NULL,
	"sealedToken" text NOT NULL,
	"linkedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_slack_links_projectId_unique" UNIQUE("projectId")
);
--> statement-breakpoint
CREATE TABLE "project_slack_messages" (
	"eventId" text PRIMARY KEY NOT NULL,
	"linkId" uuid NOT NULL,
	"eventTs" text NOT NULL,
	"threadTs" text NOT NULL,
	"prompt" text NOT NULL,
	"reply" text,
	"sentAt" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "project_slack_alerts" ADD CONSTRAINT "project_slack_alerts_linkId_project_slack_links_id_fk" FOREIGN KEY ("linkId") REFERENCES "public"."project_slack_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_slack_links" ADD CONSTRAINT "project_slack_links_projectId_user_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."user_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_slack_messages" ADD CONSTRAINT "project_slack_messages_linkId_project_slack_links_id_fk" FOREIGN KEY ("linkId") REFERENCES "public"."project_slack_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_slack_alert_fingerprint" ON "project_slack_alerts" USING btree ("linkId","fingerprint");--> statement-breakpoint
CREATE INDEX "project_slack_alert_recent" ON "project_slack_alerts" USING btree ("linkId","startedAt");--> statement-breakpoint
CREATE UNIQUE INDEX "project_slack_team_channel" ON "project_slack_links" USING btree ("teamId","channelId");--> statement-breakpoint
CREATE INDEX "project_slack_thread" ON "project_slack_messages" USING btree ("linkId","threadTs","eventTs");