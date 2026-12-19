import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";
import { required } from "./config.ts";
import { matchesSignature, validTimestamp } from "./signatures.ts";

export const slackScopes = ["incoming-webhook", "chat:write", "app_mentions:read", "channels:read", "groups:read"];
export const slackCallbackPath = "/api/slack/oauth/callback";
export const slackStateCookie = "woz-slack-oauth";
export const slackTimestamp = z.string().regex(/^\d{10}\.\d{6}$/);
const slackId = z.string().regex(/^[A-Z][A-Z0-9]{1,31}$/);
const channelId = slackId.regex(/^[CG]/);
const keyPattern = /^[a-zA-Z0-9_-]{43}$/;

export function projectSlackConfigured() {
  return Boolean(process.env.AUTH_URL && process.env.WOZ_SLACK_CLIENT_ID
    && process.env.WOZ_SLACK_CLIENT_SECRET && process.env.WOZ_SLACK_SIGNING_SECRET
    && keyPattern.test(process.env.WOZ_SLACK_ENCRYPTION_KEY ?? ""));
}

export function slackCallbackUrl() {
  return new URL(slackCallbackPath, required("AUTH_URL")).href;
}

function key(purpose: string) {
  const raw = required("WOZ_SLACK_ENCRYPTION_KEY");
  if (!keyPattern.test(raw)) throw new Error("Invalid Slack encryption key.");
  return Buffer.from(hkdfSync("sha256", Buffer.from(raw, "base64url"), "woz", purpose, 32));
}

export function projectAlertSecret(linkId: string) {
  return key("project-alert:" + linkId).toString("base64url");
}

export function sealSlackToken(token: string, linkId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key("slack-token"), iv);
  cipher.setAAD(Buffer.from(linkId));
  return Buffer.concat([iv, cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
}

export function openSlackToken(sealed: string, linkId: string) {
  const body = Buffer.from(sealed, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key("slack-token"), body.subarray(0, 12));
  cipher.setAAD(Buffer.from(linkId));
  cipher.setAuthTag(body.subarray(-16));
  return Buffer.concat([cipher.update(body.subarray(12, -16)), cipher.final()]).toString("utf8");
}

export function verifySlackRequest(headers: Headers, raw: string, secret: string, now = Date.now()) {
  const timestamp = headers.get("x-slack-request-timestamp");
  const signature = headers.get("x-slack-signature");
  return validTimestamp(timestamp, now) && signature?.startsWith("v0=") === true
    && matchesSignature(signature.slice(3), secret, `v0:${timestamp}:${raw}`);
}

const challenge = z.object({ type: z.literal("url_verification"), challenge: z.string().min(1).max(256) });
const mention = z.object({
  type: z.literal("event_callback"),
  team_id: slackId,
  api_app_id: slackId,
  event_id: z.string().regex(/^Ev[A-Z0-9]{2,32}$/),
  is_ext_shared_channel: z.boolean().optional(),
  event: z.object({
    type: z.literal("app_mention"),
    channel: channelId,
    user: slackId,
    team: slackId.optional(),
    text: z.string().max(40_000),
    ts: slackTimestamp,
    thread_ts: slackTimestamp.optional(),
    bot_id: z.string().optional(),
    subtype: z.string().optional(),
  }),
});
export const slackEvent = z.union([challenge, mention]);
export type SlackMention = z.infer<typeof mention>;

export class SlackChannelUnavailable extends Error {}

const installation = z.object({
  ok: z.literal(true),
  access_token: z.string().startsWith("xoxb-"),
  bot_user_id: slackId,
  app_id: slackId,
  team: z.object({ id: slackId }),
  incoming_webhook: z.object({ channel_id: channelId }),
  is_enterprise_install: z.boolean().optional(),
});
const channel = z.object({
  ok: z.literal(true),
  channel: z.object({
    id: channelId,
    name: z.string().min(1).max(100),
    is_member: z.boolean().optional(),
    is_archived: z.boolean().optional(),
    is_ext_shared: z.boolean().optional(),
    is_pending_ext_shared: z.boolean().optional(),
    is_org_shared: z.boolean().optional(),
    is_shared: z.boolean().optional(),
    is_global_shared: z.boolean().optional(),
    is_non_threadable: z.boolean().optional(),
    is_im: z.boolean().optional(),
    is_mpim: z.boolean().optional(),
  }),
});

async function slackApi(method: string, init: RequestInit) {
  // A fixed API origin prevents provider or user data from choosing a credential destination.
  const response = await fetch(`https://slack.com/api/${method}`, {
    ...init, redirect: "error", signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error(`Slack ${method} returned HTTP ${response.status}.`);
  return response.json();
}

export async function slackChannelInfo(token: string, id: string) {
  const body = await slackApi("conversations.info?" + new URLSearchParams({ channel: id }), {
    headers: { authorization: `Bearer ${token}` },
  });
  const result = channel.safeParse(body);
  if (!result.success) {
    if (["channel_not_found", "not_in_channel", "is_archived", "invalid_auth", "token_revoked"].includes(body?.error)) {
      throw new SlackChannelUnavailable("Slack cannot access the linked channel.");
    }
    throw new Error("Slack channel verification failed.");
  }
  const info = result.data.channel;
  if (info.id !== id || !info.is_member || info.is_archived || info.is_ext_shared
      || info.is_pending_ext_shared || info.is_org_shared || info.is_shared || info.is_global_shared
      || info.is_non_threadable || info.is_im || info.is_mpim) {
    throw new SlackChannelUnavailable("Slack requires a channel in this workspace that Woz has joined.");
  }
  return info.name;
}

export async function exchangeSlackCode(code: string) {
  const credentials = Buffer.from(required("WOZ_SLACK_CLIENT_ID") + ":" + required("WOZ_SLACK_CLIENT_SECRET"));
  const result = installation.safeParse(await slackApi("oauth.v2.access", {
    method: "POST",
    headers: { authorization: "Basic " + credentials.toString("base64"), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, redirect_uri: slackCallbackUrl() }),
  }));
  if (!result.success || result.data.is_enterprise_install) throw new Error("Slack did not grant a workspace channel.");
  const grant = result.data;
  const id = grant.incoming_webhook.channel_id;
  return {
    token: grant.access_token,
    botUserId: grant.bot_user_id,
    appId: grant.app_id,
    teamId: grant.team.id,
    channelId: id,
    channelName: await slackChannelInfo(grant.access_token, id),
  };
}

export async function postProjectSlackMessage(token: string, conversationId: string, text: string, threadTs?: string) {
  const result = z.object({ ok: z.literal(true), channel: channelId, ts: slackTimestamp })
    .safeParse(await slackApi("chat.postMessage", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        channel: conversationId, thread_ts: threadTs,
        text: text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
        mrkdwn: false, unfurl_links: false, unfurl_media: false,
      }),
    }));
  if (!result.success || result.data.channel !== conversationId) throw new Error("Slack did not accept the project message.");
  return result.data.ts;
}
