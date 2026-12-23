import { $, api, notify } from "./ui.js";
import { log } from "./console.js";

const folder = $("capture-folder");
const browse = $("choose-folder");
const reveal = $("open-folder");
const status = $("folder-status");
const reset = $("reset-folder");
const submit = $("save-folder");
const hint = "Screenshots and recordings are saved automatically.";
let saved, defaultFolder;

/** Display the effective capture folder and remember the saved path. */
function showFolder({ folder: path, defaultFolder: initial }, message = hint) {
  saved = path;
  defaultFolder = initial;
  folder.value = path;
  folder.title = path;
  folder.disabled = browse.disabled = reveal.disabled = false;
  submit.disabled = true;
  reset.disabled = path === defaultFolder;
  status.textContent = message;
  status.classList.remove("error");
}

/** Show folder errors alongside the controls that can resolve them. */
function problem(message) {
  status.textContent = message;
  status.classList.add("error");
}

/** Save a typed path or use the native desktop folder picker. */
async function changeFolder(path) {
  folder.disabled = reset.disabled = submit.disabled = browse.disabled = reveal.disabled = true;
  try {
    const data = path == null ? await window.studio.chooseFolder() : await api("preferences/update", { folder: path });
    if (data) showFolder(data, "Saved. New screenshots and recordings will go here.");
  } catch (error) {
    problem(error.message);
  } finally {
    folder.disabled = browse.disabled = reveal.disabled = false;
    reset.disabled = saved === defaultFolder;
    submit.disabled = !folder.value.trim() || folder.value.trim() === saved;
  }
}

/** Persist a partial settings change and report any failure to the user. */
export async function remember(patch) {
  try {
    return await api("preferences/update", patch);
  } catch (error) {
    log("Error", "Could not save local settings. " + error.message);
    notify("Could not save local settings. Check the settings folder permissions.");
  }
}

export const preferencesReady = api("preferences").then(data => {
  showFolder(data);
  // Update the folder controls as the path is edited.
  folder.oninput = () => {
    submit.disabled = !folder.value.trim() || folder.value.trim() === saved;
    status.classList.remove("error");
    status.textContent = submit.disabled ? hint : "Enter a full path. Missing folders will be created.";
  };

  // Apply the path entered in the Captures dialog.
  $("folder-form").onsubmit = event => {
    event.preventDefault();
    if (!submit.disabled) changeFolder(folder.value.trim());
  };
  reset.onclick = () => changeFolder("");
  browse.onclick = () => changeFolder();
  // Open the configured directory in Finder or File Explorer.
  reveal.onclick = async () => {
    try { await window.studio.openFolder(); }
    catch (error) { problem(error.message); }
  };
  $("gallery").addEventListener("close", () => {
    if (folder.disabled) return;
    folder.value = saved;
    folder.oninput();
  });
  for (const key of ["restore-device", "restore-source"]) {
    const input = $(key);
    input.checked = data[key] ?? true;
    input.disabled = false;
    input.addEventListener("change", () => remember({ [key]: input.checked }));
  }
  return data;
}).catch(error => {
  const message = "Cannot load local settings. " + error.message;
  problem(message);
  log("Error", message);
  notify(message);
  return {};
});
