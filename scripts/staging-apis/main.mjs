// Each SDK gets its own process and release. Only these two GET routes reach Shipping.
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const dirs = readdirSync(new URL(".", import.meta.url));
function releaseDir(name) {
    const matches = dirs.filter(dir => dir.startsWith(name + "-") && /^[a-f0-9]{40}$/.test(dir.slice(name.length + 1)));
    if (matches.length !== 1) throw Error("Ambiguous staging release");
    return matches[0];
}
const quoteDir = releaseDir("quote");
const shippingDir = releaseDir("shipping");
delete process.env.RAILWAY_GIT_COMMIT_SHA;
process.env.DEMO_RELEASE_SHA = quoteDir.slice(-40);
const port = process.env.PORT === "4401" ? 4402 : 4401;
const shipping = spawn(process.execPath, [`src/${shippingDir}/src/main.ts`], {
    stdio: "inherit",
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DEMO_RELEASE_SHA: shippingDir.slice(-40) },
});
const origin = `http://127.0.0.1:${port}`;
shipping.on("exit", () => { if (!stopping) process.exit(1); });
let stopping = false;
const { startTelemetry } = await import(`./${quoteDir}/src/telemetry.ts`);
const { makeApp } = await import(`./${quoteDir}/src/app.ts`);
const telemetry = startTelemetry();
const app = makeApp(true);

for (const path of ["/shipping-rate", "/shipping/health"]) {
    app.get(path, async (request, reply) => {
        const query = new URL(request.url, origin).search;
        const target = path === "/shipping-rate" ? path + query : "/health";
        const response = await fetch(origin + target, { redirect: "error", signal: AbortSignal.timeout(5000) });
        return reply.code(response.status).send(await response.json());
    });
}
for (let i = 0; i < 50; i++) {
    if (await fetch(origin + "/health").then(r => r.ok).catch(() => false)) break;
    if (i === 49) throw Error("Shipping API did not start");
    await delay(200);
}
await app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 4000) });
async function shutdown() {
    stopping = true;
    await app.close();
    shipping.kill("SIGTERM");
    await telemetry?.shutdown();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
