import { Resolver } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { performance } from "node:perf_hooks";
import { z } from "zod";

const hostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const excluded = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) excluded.addSubnet(address, bits);

export const apiCheckInput = z.object({
  path: z.string().max(500).regex(/^\/(?!\/)[A-Za-z0-9_./~!$&'()*+,;=:@%-]*(?:\?[A-Za-z0-9_./~!$&'()*+,;=:@%?-]*)?$/)
    .refine((path) => {
      const pathname = path.split("?")[0];
      return !/%(?![a-f\d]{2})|%(?:2e|2f|5c|25)|\/{2}|(?:^|\/)\.{1,2}(?:\/|$)/i.test(pathname);
    }),
  status: z.coerce.number().int().min(200).max(599),
  contains: z.string().max(160),
});

export function apiCheckTarget(deploymentUrl: string, path: string) {
  const origin = new URL(deploymentUrl);
  if (origin.protocol !== "https:" || origin.port || origin.username || origin.password ||
      origin.hostname.length > 253 || !hostname.test(origin.hostname) || isIP(origin.hostname) ||
      /\.(?:local|localhost|internal|home|lan|test|invalid|example|onion)$/.test(origin.hostname)) {
    throw new Error("Register a public HTTPS deployment URL in GitHub.");
  }
  const target = new URL(path, origin);
  if (target.origin !== origin.origin) throw new Error("Invalid endpoint path.");
  return target;
}

export function publicIPv4(addresses: string[]) {
  if (!addresses.length || addresses.some((address) => isIP(address) !== 4 || excluded.check(address))) {
    throw new Error("The deployment must resolve to public IPv4 addresses.");
  }
  return addresses[0];
}

export type ApiCheckResult = {
  status: number;
  elapsedMs: number;
  passed: boolean;
  contains: boolean | null;
};

export async function checkProjectApi(deploymentUrl: string, input: z.infer<typeof apiCheckInput>) {
  const target = apiCheckTarget(deploymentUrl, input.path);
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const address = publicIPv4(await resolver.resolve4(target.hostname));

  const start = performance.now();
  const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
    // Keep TLS verification on the deployment hostname while connecting to the validated address.
    const req = request(target, {
      method: "GET", family: 4, agent: false, maxHeaderSize: 16_384, signal: AbortSignal.timeout(7000),
      headers: { "accept-encoding": "identity", "user-agent": "Woz project API check" },
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
    }, resolve);
    req.once("error", reject);
    req.end();
  });

  const status = response.statusCode ?? 0;
  let contains: boolean | null = null;
  if (input.contains) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > 65_536) throw new Error("The response exceeded the body check limit.");
      chunks.push(chunk);
    }
    contains = Buffer.concat(chunks).toString("utf8").includes(input.contains);
  } else {
    response.destroy();
  }
  return {
    status, contains, elapsedMs: Math.round(performance.now() - start),
    passed: status === input.status && contains !== false,
  } satisfies ApiCheckResult;
}
