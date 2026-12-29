CREATE TABLE "request_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"windowStart" timestamp with time zone NOT NULL,
	"used" integer NOT NULL
);
