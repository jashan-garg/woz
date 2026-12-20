CREATE TABLE "project_agent_payments" (
	"projectId" uuid PRIMARY KEY NOT NULL,
	"orderId" text NOT NULL,
	"paymentId" text,
	"paidAt" timestamp with time zone,
	CONSTRAINT "project_agent_payments_orderId_unique" UNIQUE("orderId"),
	CONSTRAINT "project_agent_payments_paymentId_unique" UNIQUE("paymentId")
);
--> statement-breakpoint
ALTER TABLE "project_agent_payments" ADD CONSTRAINT "project_agent_payments_projectId_user_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."user_projects"("id") ON DELETE cascade ON UPDATE no action;