import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as history, POST as chat } from "../app/api/vscode/chat/route.ts";
import { DELETE as disconnect, GET as connection, POST as connect } from "../app/api/vscode/connect/route.ts";
import { closeDatabase, database } from "./db.ts";
import { userProjects } from "./schema.ts";
import { issueVscodeCode, revokeVscodeConnection, vscodeConnectionsForProject } from "./vscode-connections.ts";

const testDatabase = process.env.WOZ_VSCODE_TEST_DATABASE_URL;
const origin = "https://woz.example.test/api/vscode";
const newToken = () => "woz_vsc_" + randomBytes(32).toString("base64url");

function request(path: string, method = "GET", token?: string, body?: unknown) {
  const headers = new Headers();
  if (token) headers.set("authorization", "Bearer " + token);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request(origin + path, { method, headers, body: JSON.stringify(body) });
}

describe.skipIf(!testDatabase)("VS Code project integration", () => {
  beforeAll(async () => {
    const url = new URL(testDatabase!);
    if (url.hostname !== "127.0.0.1" || url.pathname !== "/woz_vscode_test") {
      throw new Error("Use a disposable loopback database named woz_vscode_test.");
    }
    vi.stubEnv("DATABASE_URL", url.href);
    vi.stubEnv("OPENAI_API_KEY", "fixture-key");
    await migrate(database(), { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await closeDatabase();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("keeps pairing, model input, and history scoped to one unrevoked project", async () => {
    const db = database();
    const [alpha, beta] = await db.insert(userProjects).values([
      { name: "Alpha", ownerSubject: "alpha-owner", environment: "staging", description: "ALPHA_CONTEXT" },
      { name: "Beta", ownerSubject: "alpha-owner", environment: "production", description: "BETA_CONTEXT" },
    ]).returning({ id: userProjects.id });
    expect(await issueVscodeCode(alpha.id, "beta-owner")).toBeNull();
    const tokenA = newToken();
    const tokenB = newToken();
    const codeA = await issueVscodeCode(alpha.id, "alpha-owner");
    const codeB = await issueVscodeCode(beta.id, "alpha-owner");
    const pair = (code: string | null, token: string) => connect(request("/connect", "POST", undefined, {
      code, token, workspaceName: "fixture",
    }));
    expect(await (await pair(codeA, tokenA)).json()).toEqual({ project: { id: alpha.id, name: "Alpha", environment: "staging" } });
    expect((await pair(codeA, tokenA)).status).toBe(200);
    expect((await pair(codeA, tokenB)).status).toBe(401);
    expect((await pair(codeB, tokenB)).status).toBe(200);
    expect((await connection(request("/connect"))).status).toBe(401);
    expect(await (await connection(request("/connect", "GET", tokenB))).json())
      .toEqual({ project: { id: beta.id, name: "Beta", environment: "production" } });

    const generations: Array<{ model: string; store: boolean; input: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.openai.com/v1/responses");
      generations.push(JSON.parse(String(init?.body)));
      return Response.json({
        id: "resp_fixture", object: "response", model: "gpt-6-luna", status: "completed",
        output: [{ id: "msg_fixture", type: "message", status: "completed", role: "assistant",
          content: [{ type: "output_text", text: "Fixture answer " + generations.length, annotations: [] }] }],
      });
    }));

    const threadId = randomUUID();
    const prompt = { id: randomUUID(), threadId, mode: "review", question: "Review Alpha", attachments: [
      { kind: "selection", name: "a.ts:1", text: "ALPHA_CODE" },
    ] };
    const send = (token: string, body: unknown) => chat(request("/chat", "POST", token, body));
    const read = async (token: string) => (await history(request("/chat?threadId=" + threadId, "GET", token))).json();
    expect((await send(tokenA, { ...prompt, projectId: beta.id })).status).toBe(400);
    expect((await send(tokenA, prompt)).status).toBe(200);
    expect((await send(tokenA, prompt)).status).toBe(200);
    expect(await read(tokenB)).toEqual({ turns: [] });
    expect((await send(tokenB, { ...prompt, mode: "chat", question: "Ask Beta", attachments: [] })).status).toBe(200);
    expect((await send(tokenA, { ...prompt, id: randomUUID(), question: "What should I change?", attachments: [] })).status).toBe(200);

    expect(generations).toHaveLength(3);
    expect(generations.every(({ model, store }) => model === "gpt-6-luna" && store === false)).toBe(true);
    const [first, second, followUp] = generations.map(({ input }) => JSON.parse(input));
    expect(first).toMatchObject({ project: { id: alpha.id, description: "ALPHA_CONTEXT" }, attachments: prompt.attachments, history: [] });
    expect(second).toMatchObject({ project: { id: beta.id, description: "BETA_CONTEXT" }, attachments: [], history: [] });
    expect(followUp.history).toEqual([{ question: "Review Alpha", answer: "Fixture answer 1" }]);
    expect(generations[1].input).not.toMatch(/ALPHA_CONTEXT|ALPHA_CODE|Review Alpha/);
    expect(generations[2].input).not.toMatch(/BETA_CONTEXT|Ask Beta|ALPHA_CODE/);
    expect(await read(tokenB)).toEqual({ turns: [{ id: prompt.id, question: "Ask Beta", answer: "Fixture answer 2" }] });
    expect(JSON.stringify(await read(tokenA))).not.toMatch(/ALPHA_CODE|Ask Beta/);

    // Only new generations consume quota. Replaying a saved turn still works at the cap.
    for (let i = 0; i < 6; i++) expect((await send(tokenA, { ...prompt, id: randomUUID() })).status).toBe(200);
    const limited = await send(tokenA, { ...prompt, id: randomUUID() });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect((await send(tokenA, prompt)).status).toBe(200);
    expect(generations).toHaveLength(9);
    expect((await send(tokenB, { ...prompt, id: randomUUID(), question: "Beta", attachments: [] })).status).toBe(200);

    expect(await vscodeConnectionsForProject(beta.id, "beta-owner")).toEqual([]);
    const [link] = await vscodeConnectionsForProject(beta.id, "alpha-owner");
    expect(await revokeVscodeConnection(beta.id, "beta-owner", link.id)).toBe(false);
    expect(await revokeVscodeConnection(alpha.id, "alpha-owner", link.id)).toBe(false);
    expect(await revokeVscodeConnection(beta.id, "alpha-owner", link.id)).toBe(true);
    expect((await history(request("/chat?threadId=" + threadId, "GET", tokenB))).status).toBe(401);
    expect((await send(tokenB, prompt)).status).toBe(401);
    await db.update(userProjects).set({ archivedAt: new Date() }).where(eq(userProjects.id, alpha.id));
    expect(await issueVscodeCode(alpha.id, "alpha-owner")).toBeNull();
    expect((await connection(request("/connect", "GET", tokenA))).status).toBe(401);
    expect((await disconnect(request("/connect", "DELETE", tokenA))).status).toBe(204);
  });

  it("offers anchored edits for supplied project files and rejects out-of-context edits", async () => {
    const [project] = await database().insert(userProjects).values({
      name: "Fix fixture", ownerSubject: "fix-owner", environment: "staging",
    }).returning({ id: userProjects.id });
    const code = await issueVscodeCode(project.id, "fix-owner");
    const token = newToken();
    const paired = await connect(request("/connect", "POST", undefined, { code, token, workspaceName: "fixture" }));
    expect(paired.status).toBe(200);
    const path = "src/calculate.ts";
    const before = "return count * 11;";
    const after = "return count * 12;";
    let returnedPath = path;
    vi.stubGlobal("fetch", vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const call = JSON.parse(String(init?.body));
      expect(call).toMatchObject({ model: "gpt-6-luna", store: false, text: { format: { type: "json_schema" } } });
      expect(JSON.parse(call.input)).toMatchObject({ project: { id: project.id }, editableFiles: [{ path, text: before }] });
      return Response.json({
        id: "resp_fixture", object: "response", status: "completed",
        output: [{ id: "msg_fixture", type: "message", status: "completed", role: "assistant",
          content: [{ type: "output_text", text: JSON.stringify({
            summary: "Corrected the multiplier.", edits: [{ path: returnedPath, before, after }],
          }), annotations: [] }] }],
      });
    }));
    const threadId = randomUUID();
    const submit = () => chat(request("/chat", "POST", token, {
      id: randomUUID(), threadId, mode: "fix", question: "Use 12 per unit.", attachments: [],
      editableFiles: [{ path, text: before }],
    }));
    expect(await (await submit()).json()).toMatchObject({ turn: { edits: [{ path, before, after }] } });
    returnedPath = "src/other-project.ts";
    expect(await (await submit()).json()).toMatchObject({ turn: { edits: [] } });
    const transcript = await history(request("/chat?threadId=" + threadId, "GET", token));
    expect(await transcript.text()).not.toMatch(/return count|other-project/);
  });
});
