CREATE TABLE "project_agent_subscriptions" (
	"projectId" uuid PRIMARY KEY NOT NULL,
	"checkoutId" uuid NOT NULL,
	"checkoutExpiresAt" timestamp with time zone NOT NULL,
	"subscriptionId" text,
	"planId" text NOT NULL,
	"status" text NOT NULL,
	"paidUntil" timestamp with time zone,
	CONSTRAINT "project_agent_subscriptions_subscriptionId_unique" UNIQUE("subscriptionId")
);
--> statement-breakpoint
ALTER TABLE "user_projects" ADD COLUMN "agentBillingRequired" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_agent_subscriptions" ADD CONSTRAINT "project_agent_subscriptions_projectId_user_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."user_projects"("id") ON DELETE cascade ON UPDATE no action;