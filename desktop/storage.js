import { randomUUID } from "node:crypto";
import { access, constants, mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { InputError } from "../roku/protocol.js";
import { folderPath, settings, settingsDirectory, updateHistory } from "./settings.js";

/** Create the capture directory if necessary and verify write access. */
async function prepareFolder(path) {
  try {
    await mkdir(path, { recursive: true });
    await access(path, constants.W_OK);
  } catch {
    throw new InputError("Cannot write to this folder. Check the path and permissions.");
  }
}

/** Use a filesystem-safe UTC timestamp and a random suffix for simultaneous captures. */
function captureName(prefix, mime) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${prefix}-${stamp}-${randomUUID().slice(0, 8)}.${mime.split("/")[1]}`;
}

/** Create a storage service with a shared settings queue and default capture folder. */
export function createStorage({ directory = settingsDirectory(), downloads = join(homedir(), "Downloads") } = {}) {
  const file = join(directory, "settings.json");
  const defaultFolder = join(downloads, "Captures");
  let queue = Promise.resolve();

  /** Read validated preferences from the current user's settings file. */
  async function load() {
    try {
      return settings(JSON.parse(await readFile(file, "utf8")));
    } catch (error) {
      if (error.code === "ENOENT") return {};
      throw new Error("Cannot read Roku DStudio settings.json. Check the file and permissions.");
    }
  }

  /** Replace settings atomically and clean up the temporary file on failure. */
  async function write(data) {
    const temp = file + "." + randomUUID() + ".tmp";
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(temp, JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600 });
      await rename(temp, file);
    } catch {
      await unlink(temp).catch(() => {});
      throw new Error("Cannot save Roku DStudio settings. Check disk space and permissions.");
    }
  }

  /** Serialize reads and changes from the window and folder picker and resolve the effective capture path. */
  function preferences(patch = {}) {
    const task = queue.then(async () => {
      const current = await load();
      const next = { ...current };
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new InputError("Invalid preferences.");
      for (const [key, value] of Object.entries(patch)) {
        if (key === "folder") {
          const path = value === "" ? defaultFolder : folderPath(value);
          await prepareFolder(path);
          if (path === defaultFolder) delete next.folder;
          else next.folder = path;
        } else if (key === "roku") {
          next.roku = updateHistory(current.roku, value);
        } else if (["source", "restore-device", "restore-source"].includes(key)) {
          Object.assign(next, settings({ [key]: value }));
        } else throw new InputError("Unknown preference.");
      }
      if (JSON.stringify(current) !== JSON.stringify(next)) await write(next);
      return { ...next, folder: next.folder || defaultFolder, downloads, defaultFolder };
    });
    queue = task.catch(() => {});
    return task;
  }

  /** Ensure the current output directory is ready before opening a capture. */
  async function captureFolder() {
    const { folder } = await preferences();
    await prepareFolder(folder);
    return folder;
  }

  /** Write a uniquely named screenshot without overwriting an existing file. */
  async function saveScreenshot({ mime, data }, folder = null) {
    folder ??= await captureFolder();
    const name = captureName("screen", mime);
    try {
      await writeFile(join(folder, name), data, { flag: "wx", mode: 0o600 });
    } catch {
      throw new Error("Cannot save screenshot. Check disk space and folder permissions.");
    }
    return { name, folder };
  }

  /** Keep writing to the original folder even if capture settings change mid-recording. */
  async function openRecording(mime) {
    if (!["video/webm", "video/mp4"].includes(mime)) throw new InputError("Expected WebM or MP4.");
    const folder = await captureFolder();
    const name = captureName("clip", mime);
    const temp = join(folder, "." + randomUUID() + ".part");
    const handle = await open(temp, "wx", 0o600);
    // Allow the final recorder chunk after the 512 MiB stop threshold.
    const limit = 544 * 1024 * 1024;
    let size = 0, header = Buffer.alloc(0);

    /** Check the clip header and size while writing the next chunk to disk. */
    async function append(chunk) {
      if (size + chunk.length > limit) throw new InputError("Video too large.");
      if (header.length < 12) {
        header = Buffer.concat([header, chunk.subarray(0, 12 - header.length)]);
        if (header.length === 12) {
          const valid = mime === "video/webm" ? header.readUInt32BE(0) === 0x1a45dfa3 :
            header.toString("ascii", 4, 8) === "ftyp";
          if (!valid) throw new InputError("Invalid video format.");
        }
      }
      if (chunk.length) await handle.writeFile(chunk);
      size += chunk.length;
      return size;
    }

    /** Reject incomplete clips and rename the closed temporary file into place. */
    async function finish() {
      if (size < 12) throw new InputError("Incomplete video.");
      await handle.close();
      await rename(temp, join(folder, name));
      return { name, folder };
    }

    /** Close the writer and remove its unfinished file. */
    async function cancel() {
      await handle.close().catch(() => {});
      await unlink(temp).catch(() => {});
    }

    return { append, finish, cancel };
  }

  return { preferences, captureFolder, saveScreenshot, openRecording };
}
