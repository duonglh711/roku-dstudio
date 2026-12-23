import { runScenario } from "../roku/scenario.js";
import { $, download, icon, node, notify, open, timestamp } from "./ui.js";
import { getLogs, log } from "./console.js";
import { getDevice, active, launch, press, hold, type } from "./device.js";
import { screenshot } from "./capture.js";

const example = {
  id: "roku-home", platform: "roku",
  steps: [
    { action: "keypress", key: "Home" },
    { action: "wait", ms: 1500 },
    { action: "checkpoint", id: "home", visual: ["Roku Home is visible."] }
  ]
};
let running, report;

/** Display the latest scenario step or validation error. */
function progress(text, error = false) {
  $("progress").textContent = text;
  $("progress").classList.toggle("error", error);
}

/** Run one scenario with the connected device and return a copy of its report. */
export async function run(scenario) {
  if (running) throw new Error("A test is already running.");
  running = new AbortController();
  report = null;
  $("run").replaceChildren(icon("Square"), node("span", "Stop"));
  $("report").disabled = true;
  $("automation").classList.add("running");
  $("scenario").readOnly = true;
  $("example").disabled = $("import").disabled = true;
  try {
    report = await runScenario(scenario, {
      getDevice, getLogs, active, launch, press, hold, type, screenshot,
      // Tell log assertions whether the BrightScript stream is connected.
      logsOnline: () => $("stream").classList.contains("online")
    }, {
      signal: running.signal,

      /** Show the current step in the runner and the console. */
      onStep(index, action) {
        const title = "Step " + index + "/" + scenario.steps.length + " · " + action;
        progress(title);
        log("Test", title);
      }
    });
    const { status } = report;
    const reason = report.steps.find(s => s.status === status && s.reason)?.reason;
    const summary = status + " · " + (reason || (status === "REVIEW" ? "Inspect screenshots in Captures." : report.steps.length + " steps."));
    log("Test", summary);
    progress(summary, ["FAIL","BLOCKED"].includes(status));
    return structuredClone(report);
  } finally {
    running = null;
    $("run").replaceChildren(icon("Play"), node("span", "Run test"));
    $("report").disabled = !report;
    $("automation").classList.remove("running");
    $("scenario").readOnly = false;
    $("example").disabled = $("import").disabled = false;
  }
}

/** Request cancellation of the active scenario. */
export function cancel() { running?.abort(); }

/** Bind the scenario editor, execution controls and report download. */
export function initRunner() {
  $("automation").onclick = () => open("runner");
  $("example").onclick = () => { $("scenario").value = JSON.stringify(example, null, 2); };
  $("example").click();
  $("import").onclick = () => $("scenario-file").click();
  // Load a small scenario file into the editor so it can be reviewed before running.
  $("scenario-file").onchange = async () => {
    const file = $("scenario-file").files[0];
    if (!file) return;
    if (file.size > 1024 * 1024) return notify("Choose JSON under 1 MiB.");
    $("scenario").value = await file.text();
    $("scenario-file").value = "";
  };
  $("export").onclick = () => download(new Blob([$("scenario").value], { type: "application/json" }), "scenario.json");
  $("report").onclick = () => download(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }), "report-" + timestamp() + ".json");
  // Use the same button to start a scenario or cancel the current run.
  $("run").onclick = async () => {
    if (running) return cancel();
    try { await run(JSON.parse($("scenario").value)); }
    catch (error) { progress(error instanceof SyntaxError ? "Invalid JSON." : error.message, true); }
  };
}
