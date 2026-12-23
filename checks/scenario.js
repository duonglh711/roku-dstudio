import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { entry, launch } from "./electron.js";
import { paths } from "./storage.js";

// Configure the simulated capture card exactly as a user would before running a CLI job.
const setup = await launch("workspace");
try {
  await setup.page.goto(entry);
  await setup.page.click("#choose");
  await setup.page.click("#start-video");
  await setup.page.waitForSelector("#video");
  await setup.page.waitForSelector("#source", { state: "hidden" });
} finally {
  await setup.close();
}

const file = join(paths.directory, "run.json");
const steps = [
  { action: "hold", key: "Right", ms: 80 },
  { action: "assertApp", channelId: "dev" },
  { action: "checkpoint", id: "screen" }
];
await writeFile(file, JSON.stringify({ steps }));
const desktop = await launch("scenario", { args: ["--scenario", file, "192.168.1.12"] });
try {
  await desktop.page.goto(entry);
  let job;
  for (let i = 0; i < 100 && !job; i++) {
    await sleep(60);
    job = await desktop.get("job");
  }
  assert.ok(job, "The command-line job should finish automatically.");
  const report = JSON.parse(await readFile(join(job.dir, "report.json"), "utf8"));
  assert.equal(report.status, "REVIEW", JSON.stringify(report));
  assert.equal(job.code, 3);
  const image = await readFile(join(job.dir, report.steps.at(-1).screenshot));
  assert.ok(image.length > 1000);
  console.log("Electron scenario, key hold, report and visual checkpoint passed.");
} finally {
  await desktop.close();
}
