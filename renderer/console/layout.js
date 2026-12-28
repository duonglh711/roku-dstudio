import { $, read, save } from "../ui.js";

/** Keep the preview usable when restoring a split on a smaller display. */
function bindResize() {
  const panel = $("console");
  const handle = $("log-resize");
  const main = panel.parentElement;
  const stacked = matchMedia("(max-width: 780px)");
  const key = "console-height";
  let preferred = read(key, null);
  let min, max, drag;

  const clamp = height => Math.max(min, Math.min(max, height));

  function setHeight(height) {
    const manual = Number.isFinite(height);
    main.classList.toggle("resized", manual);
    if (manual) main.style.setProperty("--console-height", clamp(height) + "px");
    else main.style.removeProperty("--console-height");
  }

  function updateLimits() {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const gap = parseFloat(getComputedStyle(main).rowGap);
    min = Math.ceil((stacked.matches ? 12 : 10) * rem);
    max = Math.max(min, Math.floor(stacked.matches ? innerHeight * .9 : main.clientHeight - 3 * gap - 17 * rem));
    handle.setAttribute("aria-valuemin", min);
    handle.setAttribute("aria-valuemax", max);
    setHeight(preferred);
  }

  function commit(height) {
    preferred = height === null ? null : clamp(height);
    setHeight(preferred);
    save(key, preferred);
  }

  updateLimits();
  window.addEventListener("resize", updateLimits);
  new ResizeObserver(() => {
    if (!panel.hidden) handle.setAttribute("aria-valuenow", panel.offsetHeight);
  }).observe(panel);

  // In a stacked layout the handle sits below the console instead of above it.
  handle.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    // Keep Roku arrow shortcuts available after a mouse drag.
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, y: event.clientY, height: panel.offsetHeight };
  };
  handle.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    const delta = (event.clientY - drag.y) * (stacked.matches ? 1 : -1);
    setHeight(drag.height + delta);
  };
  handle.onpointerup = event => {
    if (event.pointerId !== drag?.id) return;
    if (panel.offsetHeight !== drag.height) commit(panel.offsetHeight);
    else setHeight(preferred);
    drag = null;
  };
  handle.onlostpointercapture = () => {
    if (drag) setHeight(preferred);
    drag = null;
  };
  handle.ondblclick = () => commit(null);
  handle.onkeydown = event => {
    const step = stacked.matches ? -16 : 16;
    const heights = { ArrowUp: panel.offsetHeight + step, ArrowDown: panel.offsetHeight - step,
      Home: min, End: max, Enter: null };
    if (!Object.hasOwn(heights, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    commit(heights[event.key]);
  };
}

/** Recalculate wrapped rows immediately, even when the viewport itself stays the same size. */
export function bindConsoleLayout(render) {
  bindResize();
  const font = $("log-font");
  const lines = $("lines");
  function applyFont() {
    lines.style.fontSize = font.value ? font.value + "px" : "";
    lines.style.lineHeight = font.value ? "1.45" : "";
    render();
  }
  font.value = read(font.id, "");
  if (font.selectedIndex < 0) font.value = "";
  applyFont();
  font.onchange = () => {
    applyFont();
    save(font.id, font.value);
  };
}
