import { Sandbox } from "e2b";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiCheckInput, apiCheckTarget, publicIPv4 } from "./project-api-check.ts";
import { readCurrentProjectDeployment, readProjectRelease } from "./project-github.ts";
import { githubSource, storedGitHubSource, projectTestPaths } from "./project-incident-sources.ts";
import { testProjectSource } from "./sandbox.ts";

const source = {
  repository: "example/rates", token: "github_pat_fixture12345678901234567890",
  sourcePath: "src/rates.ts", testPath: "test/rates.test.ts",
};
const revision = "1".repeat(40);
const oldRevision = "0".repeat(40);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("project deployment tools", () => {
  it("keeps existing one-test GitHub connections and rejects duplicate bundle paths", () => {
    expect(projectTestPaths(githubSource.parse(source))).toEqual({
      tests: [source.testPath], files: [source.sourcePath, source.testPath],
    });
    expect(githubSource.safeParse({ ...source, supportPaths: [source.testPath] }).success).toBe(false);
  });

  it("only permits operator-provisioned installation bindings in sealed sources", () => {
    const managed = { repository: source.repository, repositoryId: 123, sourcePath: source.sourcePath, testPath: source.testPath };
    expect(githubSource.safeParse(managed).success).toBe(false);
    expect(storedGitHubSource.parse(managed)).toEqual(managed);
    expect(storedGitHubSource.safeParse({ ...managed, testPath: managed.sourcePath }).success).toBe(false);
  });

  it("reads every configured file from just the incident repository and deployed revision", async () => {
    const connection = githubSource.parse({
      ...source, additionalTestPaths: ["test/currency.test.ts"], supportPaths: ["src/currency.ts", "fixtures/rates.json"],
    });
    const { files, tests } = projectTestPaths(connection);
    const fetch = vi.fn(async (url: string) => {
      const target = new URL(url);
      if (target.pathname.endsWith("/statuses")) return Response.json([{ state: "success" }]);
      if (target.pathname.endsWith("/deployments")) return Response.json([{ id: 1, sha: revision, environment: "staging" }]);
      expect(target.searchParams.get("ref")).toBe(revision);
      const path = target.pathname.replace("/repos/example/rates/contents/", "");
      expect(files).toContain(path);
      return Response.json({ type: "file", encoding: "base64", content: Buffer.from(path).toString("base64") });
    });
    vi.stubGlobal("fetch", fetch);
    const release = await readProjectRelease(connection, revision, "staging");
    expect(release?.files).toEqual(Object.fromEntries(files.map((path) => [path, path])));
    expect(release?.testPaths).toEqual(tests);
    expect(fetch).toHaveBeenCalledTimes(2 + files.length);
  });

  it("writes the complete bundle and runs all test entries in one offline sandbox", async () => {
    vi.stubEnv("E2B_TEMPLATE", "fixture");
    vi.stubEnv("E2B_API_KEY", "fixture");
    const makeDir = vi.fn();
    const write = vi.fn();
    const summary = "# tests 2\n# pass 2\n# fail 0";
    const run = vi.fn().mockResolvedValue({ exitCode: 0, stdout: `${"a".repeat(5000)}\n${summary}`, stderr: "" });
    const kill = vi.fn().mockResolvedValue(undefined);
    const create = vi.spyOn(Sandbox, "create").mockResolvedValue({
      files: { makeDir, write }, commands: { run }, kill,
    } as unknown as Sandbox);
    const files = { "src/rates.ts": "rate", "src/currency.ts": "currency", "test/a.test.ts": "a", "test/b.test.ts": "b" };

    const result = await testProjectSource(files, ["test/a.test.ts", "test/b.test.ts"]);

    expect(create).toHaveBeenCalledWith("fixture", expect.objectContaining({
      allowInternetAccess: false, network: { allowPublicTraffic: false },
    }));
    expect(makeDir).toHaveBeenCalledWith("/tmp/woz-check/src");
    expect(write).toHaveBeenCalledWith(Object.entries(files).map(([path, data]) => ({ path: `/tmp/woz-check/${path}`, data })));
    expect(run).toHaveBeenCalledWith("node --test --test-reporter=tap ./test/a.test.ts ./test/b.test.ts",
      expect.objectContaining({ cwd: "/tmp/woz-check" }));
    expect(result.output).toContain(summary);
    expect(kill).toHaveBeenCalledOnce();
  });

  it("skips deployments outside the project environment and checks only the latest status", async () => {
    const fetch = vi.fn(async (url: string) => {
      const target = new URL(url);
      if (target.pathname.endsWith("/deployments")) return Response.json([
        { id: 3, sha: revision, environment: "other" },
        { id: 2, sha: revision, environment: "staging" },
        { id: 1, sha: oldRevision, environment: "staging" },
      ]);
      expect(target.searchParams.get("per_page")).toBe("1");
      if (target.pathname.endsWith("/2/statuses")) return Response.json([{ state: "inactive" }]);
      expect(target.pathname).toBe("/repos/example/rates/deployments/1/statuses");
      return Response.json([{ state: "success", environment_url: "https://rates.example.com" }]);
    });
    vi.stubGlobal("fetch", fetch);
    expect(await readCurrentProjectDeployment(source, "staging")).toEqual({
      sha: oldRevision, url: "https://rates.example.com",
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("keeps endpoint paths on the deployment host and rejects non-public addresses", () => {
    const url = "https://rates.example.com";
    const accepts = (path: string) => apiCheckInput.safeParse({ path, status: "200", contains: "" }).success;
    expect(accepts("/quote?quantity=2")).toBe(true);
    expect(apiCheckTarget(url, "/quote?quantity=2").href).toBe(`${url}/quote?quantity=2`);
    expect(accepts("//other.example.com")).toBe(false);
    expect(accepts("/../health")).toBe(false);
    expect(() => apiCheckTarget("https://service.internal", "/health")).toThrow();
    expect(() => publicIPv4(["1.1.1.1", "127.0.0.1"])).toThrow();
    expect(publicIPv4(["1.1.1.1"])).toBe("1.1.1.1");
  });
});
