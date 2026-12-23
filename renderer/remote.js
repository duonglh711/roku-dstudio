import { maxHoldMs } from "../roku/scenario.js";
import { $ } from "./ui.js";
import { current, handleFailure, hold, press, type } from "./device/commands.js";

const bindings = {
  ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down",
  Enter: "Select", Backspace: "Back", Escape: "Back", Home: "Home", " ": "Play", "*": "Info",
  "[": "Rev", "]": "Fwd"
};
const buttons = new Map();
let active;
let previousText = "";

/** Start a tap timer and let the Roku repeat a held key after the threshold. */
function begin(key, source) {
  if (active?.source === source) return;
  finish(active?.source, true);
  if (!current) return keyAction(key);
  const button = buttons.get(key);
  const input = { source, key, button, stop: new AbortController() };
  active = input;
  button?.classList.add("held");
  input.timer = setTimeout(() => {
    input.started = true;
    if (key === "Backspace" && $("text").value) {
      // The text field's delete button edits the draft until it is empty.
      keyAction(key);
      input.repeat = setInterval(() => {
        if (!$("text").value) return releaseInput();
        keyAction(key);
      }, 110);
      return;
    }
    hold(key, maxHoldMs, input.stop.signal).catch(handleFailure).finally(() => {
      if (active === input) releaseInput();
    });
  }, 140);
}

/** End the matching gesture and send a tap only if a hold never started. */
function finish(source, tap) {
  if (!active || active.source !== source) return;
  const input = active;
  active = null;
  clearTimeout(input.timer);
  clearInterval(input.repeat);
  input.button?.classList.remove("held");
  input.stop.abort();
  if (tap && !input.started) keyAction(input.key);
}

/** Cancel active input without generating a stray keypress. */
export function releaseInput() {
  finish(active?.source, false);
}

/** Translate keyboard shortcuts while preserving normal activation of focused buttons. */
export function keyboardInput(event) {
  const button = event.target.closest("button");
  let key = Object.hasOwn(bindings, event.key) && bindings[event.key];
  if (button?.matches(":focus-visible") && [" ", "Enter"].includes(event.key)) key = button.dataset.key;
  if (!key) return;
  event.preventDefault();
  if (event.repeat) return;
  if (button && event.key.startsWith("Arrow")) button.blur();
  begin(key, event.code || event.key);
}

/** Bind pointer, keyboard and focus events to a shared gesture lifecycle. */
export function bindRemoteKeys() {
  bindTextInput();
  for (const button of document.querySelectorAll("[data-key]")) {
    const key = button.dataset.key;
    buttons.set(key, button);
    // Capture the primary pointer so a release outside the button is still observed.
    button.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      button.setPointerCapture(event.pointerId);
      begin(key, event.pointerId);
    };

    // Accept a tap only if the pointer ends over its original button.
    button.onpointerup = event => {
      const inside = button.contains(document.elementFromPoint(event.clientX, event.clientY));
      finish(event.pointerId, inside);
    };
    button.onpointercancel = button.onlostpointercapture = event => finish(event.pointerId, false);
    button.oncontextmenu = event => event.preventDefault();
    // Pointer gestures were handled above. Keep assistive and programmatic clicks.
    button.onclick = event => { if (event.detail === 0) keyAction(key); };
  }
  document.addEventListener("keyup", event => finish(event.code || event.key, true));
  window.addEventListener("blur", releaseInput);
  window.addEventListener("pagehide", releaseInput);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseInput(); });
  document.addEventListener("focusin", event => {
    if (event.target.closest("dialog,input,textarea,select,[contenteditable]")) releaseInput();
  });
}

/** Clear both the editable draft and the text already sent to Roku. */
export function resetInput() {
  previousText = $("text").value = "";
}

/** Handle a text-field deletion or send a single remote key with visual feedback. */
function keyAction(key) {
  if (key === "Backspace" && $("text").value) {
    $("text").value = Array.from($("text").value).slice(0, -1).join("");
    if (!$("live-type").checked) return;
    previousText = $("text").value;
  }
  if (!current) return $("device").click();
  const button = buttons.get(key);
  if (button) {
    button.classList.add("pressed");
    setTimeout(() => button.classList.remove("pressed"), 140);
  }
  press(key).catch(handleFailure);
}

/** Replace only the changed suffix using Unicode code points for backspaces. */
function syncText() {
  const old = Array.from(previousText);
  const next = Array.from($("text").value);
  let common = 0;
  while (common < old.length && old[common] === next[common]) common++;
  previousText = $("text").value;
  for (let i = common; i < old.length; i++) press("Backspace").catch(handleFailure);
  if (common < next.length) type(next.slice(common).join("")).catch(handleFailure);
}

/** Bind manual text submission and live typing to the current Roku session. */
function bindTextInput() {
  // Submit the complete draft or confirm the text already sent in live mode.
  $("type").onsubmit = event => {
    event.preventDefault();
    if (!current) return $("device").click();
    if ($("live-type").checked) {
      keyAction("Enter");
      resetInput();
    } else if ($("text").value) {
      const text = $("text").value;
      type(text).then(() => { if ($("text").value === text) resetInput(); }).catch(handleFailure);
    }
  };

  // Wait for input composition to finish before synchronizing edits.
  $("text").oncompositionend = $("text").oninput = event => {
    if ($("live-type").checked && !event.isComposing) {
      if (!current) { resetInput(); return $("device").click(); }
      syncText();
    }
  };
  $("live-type").onchange = resetInput;
}
