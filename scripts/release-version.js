import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// Only stable vX.Y.Z tags participate in desktop releases.
function isReleaseTag(tag) {
  return tag.startsWith("v") && stableVersion.test(tag.slice(1));
}

// Use the package version as a floor and skip commits that already have a release.
export function nextReleaseVersion(packageVersion, tags, commitTags) {
  if (!stableVersion.test(packageVersion)) {
    throw new Error("Expected a stable X.Y.Z version in package.json");
  }
  if (commitTags.some(isReleaseTag)) return null;

  const compare = new Intl.Collator("en", { numeric: true }).compare;
  const latest = tags.filter(isReleaseTag).sort(compare).at(-1)?.slice(1);
  if (!latest || compare(packageVersion, latest) > 0) return packageVersion;

  const [major, minor, patch] = latest.split(".");
  return `${major}.${minor}.${BigInt(patch) + 1n}`;
}

// Read tags from the full checkout without creating or updating any refs.
function readTags(...options) {
  return execFileSync("git", ["tag", "--list", ...options, "v*"], { encoding: "utf8" })
    .trim().split(/\s+/);
}

// Emit a single GitHub Actions output. An empty value skips both builds.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const next = nextReleaseVersion(version, readTags(), readTags("--points-at", "HEAD"));
  if (!next) console.error("This commit already has a stable version tag. Skipping release.");
  console.log(`version=${next ?? ""}`);
}
