export const project = {
  id: "woz-demo-api",
  name: "Woz Demo API",
  service: "woz-demo-api",
  environment: "staging",
  sourceFile: "src/quote.ts",
} as const;

export const agentModel = "gpt-6-luna";

export function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

export function isLocal() {
  return process.env.WOZ_MODE === "local";
}

export function githubRepo() {
  const repo = required("GITHUB_REPO");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Invalid GITHUB_REPO");
  return repo;
}
