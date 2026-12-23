import { test } from "node:test";
import assert from "node:assert/strict";
import { nextReleaseVersion } from "../scripts/release-version.js";

test("the first release uses the package version", () => {
  assert.equal(nextReleaseVersion("0.1.0", [], []), "0.1.0");
});

test("each merge increments the highest stable patch numerically", () => {
  assert.equal(nextReleaseVersion("0.1.0", ["v0.1.0"], []), "0.1.1");
  const tags = ["v0.10.10", "v0.9.12", "v0.10.9", "v1.0.0-rc.1", "release-2.1.0"];
  assert.equal(nextReleaseVersion("0.1.0", tags, []), "0.10.11");
});

test("a higher package version takes precedence over a patch bump", () => {
  assert.equal(nextReleaseVersion("0.2.0", ["v0.1.9"], []), "0.2.0");
  assert.equal(nextReleaseVersion("1.0.0", ["v0.10.9"], []), "1.0.0");
});

test("rerunning a release skips a tagged commit and ignores unrelated tags", () => {
  assert.equal(nextReleaseVersion("0.1.0", ["v0.1.0"], ["v0.1.0"]), null);
  assert.equal(nextReleaseVersion("0.1.0", ["v0.1.0-beta"], ["v0.1.0-beta"]), "0.1.0");
});

test("invalid package versions fail before building", () => {
  for (const version of ["v1.0.0", "0.1", "1.00.1", "1.0.0-beta", "1.0.0\nversion=2"]) {
    assert.throws(() => nextReleaseVersion(version, [], []), /X\.Y\.Z/);
  }
});
