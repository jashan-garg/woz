# Woz incident pilot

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

## Connect hosted staging

1. Set up Railway web, worker, and Postgres services from this repo and the demo API as a separate staging service. The web command is `pnpm start`, the worker command is `pnpm worker`, and the schema command is `pnpm db:migrate`. Set `WOZ_MODE=hosted`. Give the operator dashboard a strong `WOZ_DASHBOARD_TOKEN` and use `woz` as its Basic Auth username until team login is built.
2. Connect Railway to the demo repo, select the staging environment, and wait for CI before deployment. Enable the GitHub App webhook for `deployment_status` at `/api/webhooks/github` and set `GITHUB_WEBHOOK_SECRET`. The worker can also read success statuses through the GitHub API. Inject the installed app ID, installation ID, and signing key into the worker's private environment.
3. Send staging telemetry to the Grafana Cloud OTLP endpoint. Set the read-only metrics, logs, and traces URLs and user IDs on the worker. Create a Grafana HTTP check for `/quote?quantity=2`. Add alert labels `project=woz-demo-api`, `service_name=woz-demo-api`, and `environment=staging`. Set the signed contact point to `/api/webhooks/grafana`, with HMAC-SHA256 and the `X-Grafana-Alerting-Timestamp` timestamp header.
4. Invite the Slack bot to the private incident channel, then set `SLACK_BOT_TOKEN` and `SLACK_CHANNEL_ID` on the worker. Supply `OPENAI_API_KEY` and `E2B_API_KEY`. Run `pnpm sandbox:template` once and set `E2B_TEMPLATE` to the resulting ID. The worker runs both quote checks in fresh sandboxes with network access disabled.

Set `DEMO_QUOTE_REGRESSION=1` only for the controlled staging failure. The incident report remains a proposal for a human operator to review.
