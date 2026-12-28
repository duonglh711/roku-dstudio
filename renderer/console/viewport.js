import { $, node } from "../ui.js";

const lines = $("lines");
const searchText = new WeakMap();
const OVERSCAN = 12;

/** Filter by source or severity and cache normalized text for repeated searches. */
export function filterEntries(data) {
  const kind = $("filter").value;
  const query = $("search").value.toLowerCase();
  if (!kind && !query) return data;
  return data.filter(e => {
    if (kind && e.source !== kind && e.level !== kind) return false;
    if (!query) return true;
    if (!searchText.has(e)) searchText.set(e, format(e).toLowerCase());
    return searchText.get(e).includes(query);
  });
}

/** Format a log entry consistently for search, copy and export. */
export const format = e => [e.time, e.source, e.level !== e.source ? e.level : "", e.message].filter(Boolean).join("  ");

// Keep all matching data available for copy/export, but lay out only the visible
// rows and a small margin. Measure wrapped lines as they enter the viewport.
const before = node("div"), after = node("div");
const mounted = new Map();
const view = [], offsets = [0];
let heights = new WeakMap(), processed = 0;
let lastTop = 0, lastWidth = 0, lastHeight = 0, lastLineHeight = 0, following = true;
lines.append(before, after);

/** Find the row at a scroll offset by binary search over cumulative heights. */
function rowAt(y) {
  y += offsets[0];
  let start = 0, end = view.length;
  while (end - start > 1) {
    const mid = (start + end) >> 1;
    if (offsets[mid] <= y) start = mid;
    else end = mid;
  }
  return start;
}

/** Use consecutive IDs to filter new entries and keep absolute offsets as older rows expire. */
function syncRows(data, reset, lineHeight) {
  const latest = data.at(-1)?.id ?? 0;
  if (reset || !data.length || processed < data[0].id - 1) {
    view.length = 0;
    offsets.length = 1;
    offsets[0] = processed = 0;
  }
  if (processed === latest) return false;
  let expired = 0;
  while (expired < view.length && view[expired].id < data[0].id) expired++;
  if (expired) {
    view.splice(0, expired);
    offsets.splice(0, expired);
  }
  const added = filterEntries(processed ? data.slice(processed + 1 - data[0].id) : data);
  for (const entry of added) {
    view.push(entry);
    offsets.push(offsets.at(-1) + (heights.get(entry) ?? lineHeight));
  }
  processed = latest;
  return !!(expired || added.length);
}

/** Reuse visible row elements and remove rows beyond the overscan margin. */
function mountRows(start, end) {
  const windowRows = new Set(view.slice(start, end));
  for (const [entry, row] of mounted) {
    if (windowRows.has(entry)) continue;
    mounted.delete(entry);
    row.remove();
  }
  let cursor = before.nextSibling;
  for (const entry of windowRows) {
    let row = mounted.get(entry);
    if (!row) {
      row = node("div", null, "entry");
      row.dataset.id = entry.id;
      row.append(node("time", entry.time), node("strong", entry.level, entry.level), node("span", entry.message));
      mounted.set(entry, row);
      lines.insertBefore(row, cursor);
    }
    cursor = row.nextSibling;
  }
}

/** Measure newly visible wrapped rows and adjust offsets from the first change. */
function measureRows(start, end, lineHeight) {
  let dirty = view.length;
  for (let i = start; i < end; i++) {
    const entry = view[i];
    if (heights.has(entry)) continue;
    const height = mounted.get(entry).getBoundingClientRect().height;
    heights.set(entry, height);
    if (height !== lineHeight) dirty = Math.min(dirty, i);
  }
  for (let i = dirty; i < view.length; i++) {
    offsets[i+1] = offsets[i] + (heights.get(view[i]) ?? lineHeight);
  }
}

/** Render the visible range while following new entries or preserving the reading position. */
export function renderRows(data, { paused, reset, append }) {
  if ($("console").hidden) return;
  const index = rowAt(lines.scrollTop);
  const anchor = view[index];
  const shift = lines.scrollTop - (offsets[index] - offsets[0]);
  const lineHeight = parseFloat(getComputedStyle(lines).lineHeight);
  const resized = lastWidth !== lines.clientWidth || lastLineHeight !== lineHeight;
  lastHeight = lines.clientHeight;
  if (resized) {
    lastWidth = lines.clientWidth;
    lastLineHeight = lineHeight;
    heights = new WeakMap();
  }
  if (reset) following = true;
  const bottom = following && $("scroll").checked && !paused;
  const changed = syncRows(data, reset || resized, lineHeight);
  if (append && !resized && !changed) return;
  if ($("count").textContent !== String(view.length)) $("count").textContent = view.length;
  // Scrolling usually leaves the anchor in place. Only search after rows have rolled off.
  let pos = bottom || reset || !anchor ? -1 : index;
  if (pos >= 0 && view[pos] !== anchor) pos = view.indexOf(anchor);
  const visible = Math.ceil(lastHeight / lineHeight);
  const start = Math.max(0, (bottom ? view.length - visible : pos) - OVERSCAN);
  const end = Math.min(view.length, start + visible + 2 * OVERSCAN);
  mountRows(start, end);
  measureRows(start, end, lineHeight);
  before.style.height = offsets[start] - offsets[0] + "px";
  after.style.height = offsets[view.length] - offsets[end] + "px";
  lines.scrollTop = bottom ? lines.scrollHeight : pos < 0 ? 0 : offsets[pos] - offsets[0] + shift;
  lastTop = lines.scrollTop;
}

/** Watch size, scroll position and filters for changes to the visible rows. */
export function bindViewport(render) {
  new ResizeObserver(() => render()).observe(lines);
  // Resume automatic scrolling only when the user reaches the bottom.
  lines.onscroll = () => {
    if ($("console").hidden || lines.scrollTop === lastTop) return;
    // Chromium may clamp scrollTop during layout before ResizeObserver runs.
    if (lines.clientWidth === lastWidth && lines.clientHeight === lastHeight) {
      following = lines.scrollTop + lastHeight >= lines.scrollHeight - 2;
    }
    render();
  };
  $("search").oninput = $("filter").onchange = () => render({ reset: true });
  $("scroll").onchange = () => { following = true; render(); };
}
