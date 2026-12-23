import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createStorage } from "../desktop/storage.js";

// Never read the user's saved devices or write test frames to their Downloads.
const parent = resolve(tmpdir());
const root = mkdtempSync(join(parent, "roku-dstudio-"));
export const paths = { directory: join(root, "settings"), downloads: join(root, "Downloads") };
export const storage = createStorage(paths);
process.on("exit", () => {
  if (dirname(root) === parent && root.startsWith(join(parent, "roku-dstudio-"))) {
    rmSync(root, { recursive: true, force: true });
  }
});
