import { $, read, save } from "./ui.js";

/** Share pointer capture, keyboard controls and saved sizes between workspace dividers. */
export function bindResize(handle, key) {
  const panel = $(handle.getAttribute("aria-controls"));
  const main = panel.parentElement;
  const stacked = matchMedia("(max-width: 780px)");
  const vertical = handle.getAttribute("aria-orientation") === "vertical";
  const size = () => vertical ? panel.offsetWidth : panel.offsetHeight;
  const coordinate = event => vertical ? event.clientX : event.clientY;
  // Stacked layouts put the console divider below the panel.
  const direction = () => !vertical && stacked.matches ? 1 : -1;
  let preferred = read(key, null);
  let min, max, drag;

  const clamp = value => Math.max(min, Math.min(max, value));

  function setSize(value) {
    const manual = Number.isFinite(value);
    if (!vertical) main.classList.toggle("resized", manual);
    if (manual) main.style.setProperty("--" + key, clamp(value) + "px");
    else main.style.removeProperty("--" + key);
  }

  function updateLimits() {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const style = getComputedStyle(main);
    if (vertical) {
      const available = main.clientWidth - 2 * parseFloat(style.paddingLeft) - parseFloat(style.columnGap);
      min = Math.ceil(12 * rem);
      max = Math.max(min, Math.floor(Math.min(28 * rem, available * .45)));
    } else {
      const gap = parseFloat(style.rowGap);
      min = Math.ceil((stacked.matches ? 12 : 10) * rem);
      max = Math.max(min, Math.floor(stacked.matches ? innerHeight * .9 : main.clientHeight - 3 * gap - 17 * rem));
    }
    handle.setAttribute("aria-valuemin", min);
    handle.setAttribute("aria-valuemax", max);
    setSize(preferred);
  }

  function commit(value) {
    preferred = value === null ? null : clamp(value);
    setSize(preferred);
    save(key, preferred);
  }

  updateLimits();
  window.addEventListener("resize", updateLimits);
  new ResizeObserver(() => {
    if (!panel.hidden) handle.setAttribute("aria-valuenow", size());
  }).observe(panel);

  handle.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    // Keep Roku arrow shortcuts available after a mouse drag.
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, start: coordinate(event), size: size() };
  };
  handle.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    setSize(drag.size + (coordinate(event) - drag.start) * direction());
  };
  handle.onpointerup = event => {
    if (event.pointerId !== drag?.id) return;
    if (size() !== drag.size) commit(size());
    else setSize(preferred);
    drag = null;
  };
  handle.onlostpointercapture = () => {
    if (drag) setSize(preferred);
    drag = null;
  };
  handle.ondblclick = () => commit(null);
  handle.onkeydown = event => {
    const step = direction() * 16;
    const sizes = {
      [vertical ? "ArrowLeft" : "ArrowUp"]: size() - step,
      [vertical ? "ArrowRight" : "ArrowDown"]: size() + step,
      Home: min, End: max, Enter: null
    };
    if (!Object.hasOwn(sizes, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    commit(sizes[event.key]);
  };
}
