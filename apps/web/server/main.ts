// Starts the web server. Settings come from the environment, see .env.example.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReleaseEvent } from "@entrambi/core";
import { isTooOld, type Payment } from "@entrambi/core/stellar";
import { Answers, bedrock } from "./ai.ts";
import { api } from "./api.ts";
import { Feed } from "./feed.ts";
import { prepareGround } from "./ground.ts";
import { Payments } from "./payments.ts";
import { phoneLine } from "./twilio.ts";
import { Visit } from "./visit.ts";

const port = Number(process.env.PORT ?? 8080), host = process.env.HOST ?? "127.0.0.1", data = process.env.DATA_DIR ?? "data";
const live = process.env.AI === "bedrock";
const IDLE_READ = 3600_000;

/** Only the kind of problem. Never what a caller said or typed. */
const onError = (e: unknown) => {
  const { name = "Problem", message = "unknown" } = (e ?? {}) as { name?: string; message?: string };
  console.error(new Date().toISOString(), `${name}: ${String(message).split("\n")[0]!.slice(0, 200)}`);
};

mkdirSync(data, { recursive: true });
console.log("Preparing test accounts on Stellar testnet. The first start can take a minute.");
const ground = await prepareGround(join(data, "testnet-keys.json"));
void ground.abroad.stock().catch(onError);
const answers = new Answers({ ask: live ? bedrock(process.env.AWS_REGION) : null, perDay: Number(process.env.AI_PER_DAY ?? 1000) });
const { line, why } = phoneLine(process.env);
const phone = line && { origin: line.origin, answers: new Answers({ ask: bedrock(process.env.AWS_REGION), perDay: Number(process.env.PHONE_AI_PER_DAY ?? 200) }) };
const latest = async () => (await ground.net.server.getLatestLedger()).sequence;
const releases = new Feed<ReleaseEvent>(async () => ground.chain.releases(await latest()), isTooOld);
const payments = new Feed<Payment>(async () => ground.chain.payments(ground.token, await latest()), isTooOld);
const visits = new Set<Visit>();

const settle = async (work: Promise<unknown>[]) => {
  for (const r of await Promise.allSettled(work)) if (r.status === "rejected") onError(r.reason);
};
let lastRead = Date.now();
const read = async () => { lastRead = Date.now(); await settle([releases.pull(), payments.pull()]); };
await read();

const server = api({
  dist: fileURLToPath(new URL("../dist", import.meta.url)), onError, ...(line ? { phone: line } : {}),
  payments: new Payments({ ground, onError, path: join(data, "payments.json") }),
  start: () => {
    const visit = new Visit({ ground, answers, releases, payments, onError, ...(phone ? { phone } : {}) });
    visits.add(visit);
    return visit;
  },
});
server.listen(port, host, () => console.log(`Ready on http://localhost:${port}. AI: ${live ? "live" : "saved example answers only"}. Real phone: ${why}.${line ? " Phone calls use live AI." : ""}`));

// Ask Stellar often while someone is looking, and once an hour when nobody is,
// because the public server keeps events for only a week.
for (;;) {
  await new Promise((r) => setTimeout(r, 2000));
  for (const v of visits) if (v.over()) visits.delete(v);
  const active = [...visits].filter((v) => v.watched());
  if (active.length === 0 && Date.now() - lastRead < IDLE_READ) continue;
  await read();
  await settle(active.map((v) => v.poll()));
}
