import { $, api, icon, iconButton, node, notify, open, read, save } from "./ui.js";

const pageSize = 4;
const logos = new Map();
let device, storageKey, launch, editing, installed, loading;
let pins = [], page = 0;

/** Share artwork requests between the remote and editor without storing images in preferences. */
function logo(id, fallback = "") {
  const box = node("span", fallback, "channel-logo");
  if (!fallback) box.append(icon("LayoutGrid"));
  if (!logos.has(id)) {
    logos.set(id, api("icon", { ip: device.ip, channelId: id }).catch(() => null));
  }
  logos.get(id).then(blob => {
    if (!blob || !box.isConnected) return;
    const img = node("img");
    img.alt = "";
    const url = URL.createObjectURL(blob);
    img.onload = () => { URL.revokeObjectURL(url); box.replaceChildren(img); };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  });
  return box;
}

/** Render the current page of channel shortcuts and its navigation controls. */
function renderRemote() {
  const tiles = $("channel-tiles");
  const manage = $("manage-shortcuts");
  const next = $("next-shortcuts");
  const pages = Math.ceil(pins.length / pageSize);
  page = Math.min(page, Math.max(0, pages - 1));
  tiles.hidden = !pins.length;
  tiles.replaceChildren();
  next.hidden = pages <= 1;
  if (!next.hidden) next.title = "Next shortcuts (" + (page + 1) + "/" + pages + ")";
  manage.title = pins.length ? "Manage shortcuts" : "Add channel shortcut";
  manage.setAttribute("aria-label", manage.title);
  manage.classList.toggle("icon", !!pins.length);
  if (pins.length) manage.replaceChildren(icon("Pencil"));
  else manage.replaceChildren(icon("Plus"), manage.title);
  const visible = pins.slice(page * pageSize, (page + 1) * pageSize);
  for (const { id, name } of visible) {
    const button = node("button");
    button.title = "Launch " + name;
    button.setAttribute("aria-label", button.title);
    button.onclick = () => launch(id);
    if (visible.length === 1) button.append(logo(id), node("span", name, "channel-name"));
    else button.append(logo(id, name));
    tiles.append(button);
  }
}

/** Clear cached artwork so the remote can fetch updated channel icons. */
export function refreshLogos() {
  logos.clear();
  renderRemote();
}

/** Switch to the saved shortcuts for the selected Roku. */
export function setShortcutDevice(target) {
  $("channel-shortcuts").close();
  device = target;
  storageKey = device && "channel-shortcuts." + (device.serial || device.ip);
  const stored = device && read(storageKey, []);
  pins = Array.isArray(stored) ? stored.filter(pin => typeof pin?.id === "string" && typeof pin.name === "string") : [];
  page = 0;
  refreshLogos();
}

/** Check whether this device already has a shortcut for the channel. */
function pinned(id) {
  return pins.some(pin => pin.id === id);
}

/** Reflect the saved pin state in the star button and its accessible label. */
function syncStar(button) {
  const selected = pinned(button.dataset.channel);
  button.title = (selected ? "Unpin " : "Pin ") + button.dataset.name;
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-pressed", selected);
}

/** Create the pin toggle shown alongside an installed channel. */
export function pinButton(id, name) {
  const star = iconButton("Star", "Pin", () => {
    if (pinned(id)) remove(id);
    else storePin({ id, name: name || id });
  });
  star.dataset.channel = id;
  star.dataset.name = name;
  syncStar(star);
  return star;
}

/** Save shortcuts for this Roku and refresh the controls that display them. */
function persist() {
  save(storageKey, pins);
  renderRemote();
  document.querySelectorAll("#app-list [data-channel]").forEach(syncStar);
  if ($("channel-shortcuts").open) renderEditor();
}

/** Remove a shortcut and update any open editor. */
function remove(id) {
  pins = pins.filter(pin => pin.id !== id);
  persist();
}

/** Insert a new shortcut or replace the edited one in its original position. */
function storePin(pin, previousId) {
  const index = previousId ? pins.findIndex(item => item.id === previousId) : pins.length;
  pins[index] = pin;
  page = Math.floor(index / pageSize);
  persist();
  if ($("channel-shortcuts").open) $("pinned-list").children[index].scrollIntoView({ block: "nearest" });
}

/** Preview the selected channel and show manual fields when needed. */
function preview() {
  const id = $("shortcut-channel").value;
  const manual = !id && !!installed;
  $("manual-channel").hidden = $("shortcut-id").disabled = !manual;
  const selected = installed?.find(app => app.id === id);
  $("shortcut-name").placeholder = selected?.name || $("shortcut-id").value.trim() || "Shortcut name";
  const channel = id || $("shortcut-id").value.trim();
  $("shortcut-preview").replaceChildren(/^[\w-]{1,64}$/.test(channel) ? logo(channel) : icon("LayoutGrid"));
}

/** Populate the shortcut form for a new or existing pin. */
function edit(pin) {
  editing = pin;
  const select = $("shortcut-channel");
  select.replaceChildren();
  select.disabled = $("save-shortcut").disabled = $("shortcut-name").disabled = !installed;
  if (installed) {
    for (const app of installed) {
      if (app.id === pin?.id || !pinned(app.id)) select.add(new Option(app.name + " · " + app.id, app.id));
    }
    select.add(new Option("Enter channel ID…", ""));
    if (pin) select.value = installed.some(app => app.id === pin.id) ? pin.id : "";
  } else select.add(new Option("Loading channels…", ""));
  $("shortcut-id").value = !select.value && pin ? pin.id : "";
  $("shortcut-name").value = pin?.name || "";
  $("cancel-edit").hidden = !pin;
  $("save-shortcut").textContent = pin ? "Save changes" : "Add shortcut";
  preview();
}

/** Render the list of editable shortcuts for the current device. */
function renderEditor() {
  const list = $("pinned-list");
  list.replaceChildren();
  if (!pins.length) list.append(node("p", "Choose a channel below or use the star in Apps to pin it here."));
  for (const pin of pins) {
    const row = node("div", null, "line");
    const name = node("span", pin.name, "channel-name");
    name.title = pin.name + " · " + pin.id;
    row.append(logo(pin.id), name, iconButton("Pencil", "Edit " + pin.name, () => {
      edit(pin);
      $("shortcut-name").focus();
    }), iconButton("Trash2", "Remove " + pin.name, () => remove(pin.id)));
    list.append(row);
  }
  edit();
}

/** Load installed channels for the editor and ignore stale device responses. */
async function manage() {
  if (!device) {
    $("device").click();
    return notify("Connect a Roku to add channel shortcuts.");
  }
  const target = device;
  installed = null;
  renderEditor();
  open("channel-shortcuts");
  const request = api("apps", { ip: target.ip });
  loading = request;
  const apps = await request.catch(() => null);
  if (request !== loading || target !== device || !$("channel-shortcuts").open) return;
  installed = apps || [];
  edit(editing);
  if (!apps) notify("Could not load apps. Enter a channel ID instead.");
}

/** Connect the shortcut editor and remote tiles to the channel launcher. */
export function initShortcuts(onLaunch) {
  launch = onLaunch;
  $("manage-shortcuts").onclick = manage;
  // Cycle through the available pages of pinned channels.
  $("next-shortcuts").onclick = () => {
    page = (page + 1) % Math.ceil(pins.length / pageSize);
    renderRemote();
  };
  $("cancel-edit").onclick = () => edit();
  // Refresh the preview after selecting an installed channel.
  $("shortcut-channel").onchange = () => {
    $("shortcut-id").value = $("shortcut-name").value = "";
    preview();
  };
  $("shortcut-id").onchange = preview;
  // Validate the channel ID and prevent duplicate shortcuts before saving.
  $("shortcut-form").onsubmit = event => {
    event.preventDefault();
    if (!installed) return;
    const id = $("shortcut-channel").value || $("shortcut-id").value.trim();
    if (id !== editing?.id && pinned(id)) return notify("This channel is already pinned.");
    const name = $("shortcut-name").value.trim() || installed.find(app => app.id === id)?.name || id;
    storePin({ id, name }, editing?.id);
  };
}
