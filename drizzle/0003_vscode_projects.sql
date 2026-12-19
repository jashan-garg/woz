CREATE TABLE "vscode_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"codeHash" text NOT NULL,
	"codeExpiresAt" timestamp with time zone NOT NULL,
	"tokenHash" text,
	"workspaceName" text,
	"connectedAt" timestamp with time zone,
	"revokedAt" timestamp with time zone,
	CONSTRAINT "vscode_connections_codeHash_unique" UNIQUE("codeHash"),
	CONSTRAINT "vscode_connections_tokenHash_unique" UNIQUE("tokenHash")
);
--> statement-breakpoint
CREATE TABLE "vscode_turns" (
	"connectionId" uuid NOT NULL,
	"threadId" uuid NOT NULL,
	"id" uuid NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vscode_turns_connectionId_threadId_id_pk" PRIMARY KEY("connectionId","threadId","id")
);
--> statement-breakpoint
ALTER TABLE "vscode_connections" ADD CONSTRAINT "vscode_connections_projectId_user_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."user_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vscode_turns" ADD CONSTRAINT "vscode_turns_connectionId_vscode_connections_id_fk" FOREIGN KEY ("connectionId") REFERENCES "public"."vscode_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vscode_connections_project" ON "vscode_connections" USING btree ("projectId","connectedAt");--> statement-breakpoint
CREATE INDEX "vscode_turns_thread_time" ON "vscode_turns" USING btree ("connectionId","threadId","createdAt");