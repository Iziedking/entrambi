// Prints a saved run of `pnpm demo`. Nothing is sent and nothing is checked.
import { readFileSync } from "node:fs";

const run = JSON.parse(readFileSync(new URL("./saved-run.json", import.meta.url), "utf8")) as { recordedAt: string; lines: string[] };
const label = `REPLAY of a real run on ${run.recordedAt.slice(0, 16).replace("T", " ")} UTC. For a live run, use: pnpm demo`;
console.log([label, "", ...run.lines, "", label].join("\n"));
