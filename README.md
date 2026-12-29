# Woz incident pilot

[Watch Woz investigate the 2 kg bug (32 seconds)](https://drive.google.com/file/d/1VOlUnFwONiZVS8DqhYAjm8SgMelfwwcI/view)

Woz receives a signed Grafana alert for the staging quote API, records one incident, and queues the investigation in Postgres. The worker sends the alert to Slack, correlates the failing log and trace with the deployed commit, checks the failure in an isolated sandbox, and posts a recovery proposal to the same thread after the patch passes. The project-scoped incident view shows the evidence, test results, and diff.

## Run the local demo

Keep the [demo API](https://github.com/jashan-garg/woz-demo-api) in a sibling checkout. Use Node.js 24 and pnpm 11 in both repos. Install dependencies with `pnpm install --frozen-lockfile`.

Copy `.env.example` to `.env` in Woz. Set `WOZ_GRAFANA_WEBHOOK_SECRET` to a random secret such as the output of `openssl rand -hex 32`. The Grafana and Postgres credentials in the example are for the loopback-only Compose services.

```sh
docker compose up -d
docker pull node:24-alpine
pnpm db:migrate
```

Run `pnpm dev` and `pnpm worker` in separate terminals from Woz. Start the demo API from its own checkout with the controlled staging regression and the real local Git revision.

```sh
DEMO_RELEASE_SHA="$(git rev-parse HEAD)" DEMO_QUOTE_REGRESSION=1 HOST=127.0.0.1 \
  OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 OTEL_METRIC_EXPORT_INTERVAL=2000 \
  OTEL_BSP_SCHEDULE_DELAY=500 OTEL_BLRP_SCHEDULE_DELAY=500 pnpm start
```

Run `pnpm demo:probe` from Woz. It probes the real quote endpoint and sends the same signed alert twice. The first delivery records an incident and the retry records zero. Watch the worker and open [the incident view](http://127.0.0.1:3000). The local path uses real Grafana telemetry, Postgres, and a network-disabled Docker sandbox. Without external credentials, the proposal comes from the staging fixture and Slack messages appear as a local preview.

## Project dashboard and Google sign-in

Create a **Web application** OAuth client in Google Cloud with an authorized redirect URI of `http://localhost:3000/api/auth/callback/google` for local development. Add the HTTPS callback for each deployed origin. If the Google consent screen is in testing mode, add the Google accounts that will test sign-in.

Set `AUTH_URL` to the matching origin and set `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, and `AUTH_SECRET` in the gitignored `.env` or the hosting environment. Generate `AUTH_SECRET` with `openssl rand -base64 32`. Run `pnpm db:migrate` before starting the app.

Sign in at `/` to create, edit, archive, and restore projects. Each project belongs to the Google account that created it. The GitHub repository field records the project’s repo. New projects show agent setup as pending.

The existing staging demo lives at `/incidents` and uses the operator credentials below. Existing incident links redirect there. The investigation worker uses `gpt-6-luna`.

## Link Slack to a project

Create a **Woz Projects** Slack app from [the app manifest](integrations/slack/manifest.json). The OAuth redirect and Events API URL must use the origin in `AUTH_URL`. Set `WOZ_SLACK_CLIENT_ID`, `WOZ_SLACK_CLIENT_SECRET`, and `WOZ_SLACK_SIGNING_SECRET` from the app credentials. Set `WOZ_SLACK_ENCRYPTION_KEY` to a stable 32-byte key encoded as unpadded Base64URL. Run `node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'` to generate it. Keep those values in the server environment. Deploy the web service with `pnpm db:migrate`, start the worker, and verify the Events API request URL in Slack. The existing demo has its own Slack bot settings.

Open a project, choose **Connect Slack**, and select a public or private Slack channel in the workspace. Invite **Woz Projects** to the channel before completing the connection. If the initial Slack authorization installed Woz, invite it and connect again. Each channel can be linked to one project. Use an unshared workspace channel.

Mention **@Woz Projects** in the linked channel to start a chat. Mention it again in the same thread to continue. Replies use the linked project's settings, recent alerts sent to that link, and earlier Woz messages in that thread. The worker uses `gpt-6-luna`.

For incident alerts, copy the project's URL and signing secret from **Grafana alert setup** into a Grafana webhook contact point. Enable HMAC-SHA256 and set the timestamp header to `X-Grafana-Alerting-Timestamp`. Route that project's alert rules to the contact point. Woz posts firing notifications and threads resolved notifications beneath them. Archiving pauses delivery. Changing the channel gives the project a new alert URL and signing secret.

Set `WOZ_SLACK_TEST_DATABASE_URL` to a disposable loopback Postgres database named `woz_slack_test` to include the Slack integration checks in `pnpm test`. The tests migrate the database and simulate provider responses.

## Connect a project's incident sources

Set `WOZ_INCIDENT_SOURCES_KEY` to a stable 32-byte key encoded as unpadded Base64URL before deploying Woz. Project credentials are encrypted with this key.

1. Open the project and select **GitHub** under **Project connections**. Connect a GitHub fine-grained token scoped to the repository with read access to Contents and Deployments. Choose one JavaScript or TypeScript source file to patch and up to eight offline tests for Node's test runner. List any local imports, JSON fixtures, and package.json needed by the tests as supporting files (up to sixteen). Woz keeps their directory paths and reads all files from the incident's deployed commit. Use Node's built-in modules and keep each file under 16 KB and the bundle under 96 KB. Publish successful GitHub deployment statuses using the environment name in Woz.
2. Connect the three Grafana Cloud query URLs and tenant IDs with an access-policy token that has `logs:read`, `metrics:read` and `traces:read`. Configure your OpenTelemetry resources with `service.name` and `deployment.environment.name`. Error logs must expose `trace_id`, `release_sha` and the field specified under **Error field in logs**. The error counter must carry `service_name`, `environment` and `outcome="error"` labels.
3. Link a Slack channel. Send external monitor alerts to the project webhook in **Grafana alert setup** and include `service_name` and `environment` labels matching the connection. The worker records the incident, sends an alert and tests a proposed patch in fresh network-disabled E2B sandboxes. Review the proposal in the Slack thread or under **View incidents**.

## Run project checks

Open an active agent's **Project tools** after connecting GitHub. The tools use the current successful deployment in the project's configured environment.

- **API check** sends one GET request to the public HTTPS origin in the GitHub deployment status's `environment_url`. Enter a relative path like `/quote?quantity=2`, an expected status, and optional text to match in a response body up to 64 KB. Woz reports the status, elapsed time and pass or fail.
- **Dependency upgrades** compares the selected public npm packages' stable latest versions with their declared ranges in the deployed root `package.json`. GPT-6 Luna suggests an upgrade order and verification steps. Review the results before changing dependencies.

## Connect VS Code to a project

Download the VSIX from your project’s VS Code page, install it, and open the **Woz** sidebar in a trusted workspace. In the dashboard, open your project and select **VS Code** under **Project connections** to generate a code. In VS Code, choose **Connect project** and paste the code. The code expires after five minutes. You can revoke a connection from the same dashboard page.

Each workspace folder has its own connection and chat. Use **Switch folder** in a multi-root workspace, **Chat** for development questions, and **Review** for findings. When you send a message, Woz includes the open source file shown above the composer. Uncheck its name to leave it out, or use the attachment buttons to choose a selection, file, or Git diff. The extension shows suggestions in chat for you to apply.

**Search linked project files** adds relevant source excerpts from the selected folder and follows relative JavaScript and TypeScript imports. GPT-6 Luna uses those excerpts to answer questions that span files.

Choose **Fix** to request edits to existing project files, inspect the diffs, and apply the proposal in VS Code.

Run `pnpm db:migrate` before serving the extension routes. The extension defaults to Railway staging. For a local server, set `woz.serverUrl` in VS Code user settings to your Woz origin. See [the extension README](integrations/vscode/README.md) for packaging and verification.

## Connect hosted staging

1. Create a Railway `staging` environment with private Postgres, Woz, and the demo API. Set Woz's `DATABASE_URL` to the private Postgres connection string, `WOZ_MODE=hosted`, and `WOZ_PUBLIC_URL` to its HTTPS origin. Give the dashboard a strong `WOZ_DASHBOARD_TOKEN` and use `woz` as its Basic Auth username until team login is built.
2. To run the dashboard and worker in one staging service, set the start command to `node scripts/start-staging.ts` and the health check to `/api/health`. The launcher migrates the database before starting both processes and shuts down the service if a process exits. For separate services, use `pnpm db:migrate` as the web pre-deploy command, `pnpm start` as the web command, and `pnpm worker` as the worker command.
3. Deploy a demo API revision that passed CI. A GitHub-connected deployment provides the commit SHA automatically. When uploading with the Railway CLI, set `DEMO_RELEASE_SHA` to the uploaded commit and verify it at `/health` before recording a successful `staging` deployment in GitHub. Inject the Woz Demo GitHub App ID, installation ID, and signing key into the worker's private environment. For push delivery of deployment statuses, enable the GitHub App webhook at `/api/webhooks/github` and set `GITHUB_WEBHOOK_SECRET` on the web service. The worker also checks deployment status through the GitHub API.
4. Send staging telemetry to the Grafana Cloud OTLP endpoint. Set the read-only metrics, logs, and traces URLs and user IDs on the worker. Create a Grafana HTTP check for `/quote?quantity=2`. Add alert labels `project=woz-demo-api`, `service_name=woz-demo-api`, and `environment=staging`. Set the signed contact point to `/api/webhooks/grafana`, with HMAC-SHA256 and the `X-Grafana-Alerting-Timestamp` timestamp header.
5. Invite the Slack bot to the private incident channel, then set `SLACK_BOT_TOKEN` and `SLACK_CHANNEL_ID` on the worker. Supply `OPENAI_API_KEY` and `E2B_API_KEY`. Run `pnpm sandbox:template` once and set `E2B_TEMPLATE` to the resulting ID. The worker runs both quote checks in fresh sandboxes with network access disabled.

Set `DEMO_QUOTE_REGRESSION=1` only for the controlled staging failure. The incident report remains a proposal for a human operator to review.

## Managed project monitoring

For a repository already granted to the read-only GitHub App, a server operator can bind the installation with
`node scripts/link-project-app.ts PROJECT_UUID OWNER/REPO NUMERIC_REPO_ID ENVIRONMENT SOURCE_PATH TEST_PATH [SUPPORT_PATH...]`.
Connect Grafana first. The script checks the project, environment and repository, verifies access and refuses to replace a saved connection. Woz requests a fresh repository-scoped installation token for each operation and revokes it afterwards.

To check an endpoint from the worker once a minute, set `WOZ_API_MONITOR` to a JSON object with `projectId`, `repository`, `service`, `environment`, `origin` (public HTTPS), `path` (including any query), `status` (number) and `contains` (expected substring). Keep credentials out of the URL. Two failed samples ten seconds apart open an incident. The next passing check resolves it. The same project needs an active agent, matching telemetry and a linked Slack channel. Monitoring uses pg-boss and continues independently of the website.

The two sample APIs can share a Railway service. From Woz, run `sh scripts/staging-apis/bundle.sh OUTPUT_DIRECTORY QUOTE_SHA SHIPPING_SHA` with sibling checkouts. Upload the clean output as the service root. The existing quote routes stay at `/health` and `/quote`. Shipping uses `/shipping/health` and `/shipping-rate`. Verify both releases and record the matching GitHub deployments.

Each project gets eight chat generations per minute and forty per hour across Slack and VS Code, six investigations per hour and eight upgrade reviews per hour. Incident delivery has a separate budget from chat. The dashboard also limits project creation, pairing, billing and source verification. Public HTTP burst limits return 429 with Retry-After.
