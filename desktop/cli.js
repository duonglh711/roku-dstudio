import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { localIP } from "../roku/protocol.js";
import { validate } from "../roku/scenario.js";

const codes = { COMPLETED: 0, FAIL: 1, BLOCKED: 2, REVIEW: 3, CANCELLED: 130 };

/** Validate command-line input before opening a device or sending any commands. */
export async function readScenario(args, output = "artifacts") {
  const index = args.indexOf("--scenario");
  if (index === -1) return null;
  const [file, ip = process.env.ROKU_IP] = args.slice(index + 1);
  if (!file || !localIP(ip)) throw new Error("Usage: npm run scenario -- <scenario.json> <roku-ip>");
  const scenario = JSON.parse(await readFile(resolve(file), "utf8"));
  validate(scenario);
  const dir = resolve(output, "studio-" + new Date().toISOString().replace(/[:.]/g, "-"));
  await mkdir(dir, { recursive: true });
  return { scenario, ip, dir };
}

/** Write a CLI report alongside the checkpoint images and return its process exit code. */
export async function writeReport(dir, report) {
  if (!Object.hasOwn(codes, report.status)) throw new Error("Invalid report status.");
  await writeFile(join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ status: report.status, dir }));
  return codes[report.status];
}
