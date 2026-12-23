export const keys = new Set([
  "Home", "Rev", "Fwd", "Play", "Select", "Left", "Right", "Down", "Up",
  "Back", "InstantReplay", "Info", "Backspace", "Search", "Enter",
  "VolumeDown", "VolumeMute", "VolumeUp", "Power", "PowerOff", "PowerOn"
]);
export const maxHoldMs = 30000;

/** Wait between scenario steps and interrupt promptly on cancellation. */
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    // Cancel the timer and propagate the scenario's abort reason.
    const abort = () => { clearTimeout(id); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
  });
}

class AssertionError extends Error {}

/** Require a nonempty string for scenario identifiers and text. */
function hasText(value) {
  return typeof value === "string" && value.length > 0;
}

/** Limit step waits to whole milliseconds within the allowed interval. */
function validDuration(ms) {
  return Number.isInteger(ms) && ms >= 0 && ms <= 120000;
}

/** Check all steps before the first command can affect a device. */
export function validate(scenario) {
  if (scenario?.platform && scenario.platform !== "roku") throw new Error("Select a Roku scenario.");
  if (!Array.isArray(scenario?.steps) || !scenario.steps.length || scenario.steps.length > 500) {
    throw new Error("A scenario needs 1–500 steps.");
  }
  const ids = new Set();
  for (const [index, step] of scenario.steps.entries()) {
    let valid = false;
    switch (step?.action) {
      case "launch": valid = step.channelId == null || (hasText(step.channelId) && /^[\w-]{1,64}$/.test(step.channelId)); break;
      case "keypress": valid = keys.has(step.key); break;
      case "hold": valid = keys.has(step.key) && Number.isInteger(step.ms) && step.ms > 0 && step.ms <= maxHoldMs; break;
      case "text": valid = hasText(step.text) && step.text.length <= 256; break;
      case "wait": valid = validDuration(step.ms ?? 1000); break;
      case "assertApp": valid = hasText(step.channelId); break;
      case "waitLog": valid = hasText(step.includes) && validDuration(step.timeout ?? 5000); break;
      case "checkpoint":
        valid = hasText(step.id) && !ids.has(step.id) && (!step.network || Array.isArray(step.network));
        ids.add(step.id);
        break;
    }
    if (!valid) throw new Error("Invalid or unsupported step " + (index + 1) + ".");
  }
}

/** Run a single step and attach its result or evidence to the report. */
async function execute(step, signal, context, result) {
  const { launch, press, type, active, getLogs, logsOnline, screenshot } = context.driver;
  switch (step.action) {
    case "launch": return launch(step.channelId, step.params);
    case "keypress": return press(step.key);
    case "hold": return context.driver.hold(step.key, step.ms, signal);
    case "text": return type(step.text);
    case "wait": return delay(step.ms ?? 1000, signal);
    case "assertApp": {
      const app = await active();
      if (!app) throw new Error("Active app unavailable.");
      if (app.id !== step.channelId) throw new AssertionError("Unexpected active channel.");
      break;
    }
    case "waitLog": {
      const end = Date.now() + (step.timeout ?? 5000);
      while (true) {
        const [match] = getLogs({ source: "Roku", includes: step.includes, since: context.since });
        if (match) {
          context.since = match.id;
          break;
        }
        if (!logsOnline()) throw new Error("BrightScript logs unavailable.");
        if (Date.now() >= end) throw new AssertionError("Timed out waiting for log.");
        await delay(100, signal);
      }
      break;
    }
    case "checkpoint": {
      result.id = step.id;
      const file = await screenshot(signal);
      result.screenshot = file.name;
      result.status = "REVIEW";
      if (step.network?.length) {
        result.status = "BLOCKED";
        result.reason = "Use an automation runner with Charles HAR support for network checks.";
      }
      break;
    }
  }
}

/** Run validated steps in order and record the final status and timing. */
export async function runScenario(scenario, driver, { signal = new AbortController().signal, onStep } = {}) {
  validate(scenario);
  const device = driver.getDevice();
  if (!device) throw new Error("Connect a Roku device first.");
  const context = { driver, since: driver.getLogs().at(-1)?.id ?? 0 };
  const report = { startedAt: new Date().toISOString(), steps: [] };
  let status = "COMPLETED";
  for (const [index, step] of scenario.steps.entries()) {
    const result = { index: index + 1, action: step.action, startedAt: new Date().toISOString() };
    report.steps.push(result);
    onStep?.(result.index, step.action);
    try {
      signal.throwIfAborted();
      if (driver.getDevice()?.ip !== device.ip) throw new Error("Device changed during test.");
      await execute(step, signal, context, result);
      signal.throwIfAborted();
      if (driver.getDevice()?.ip !== device.ip) throw new Error("Device changed during test.");
      result.status ??= "COMPLETED";
      if (result.status === "BLOCKED") status = "BLOCKED";
      if (result.status === "REVIEW" && status !== "BLOCKED") status = "REVIEW";
    } catch (error) {
      status = result.status = signal.aborted ? "CANCELLED" : error instanceof AssertionError ? "FAIL" : "BLOCKED";
      result.reason = signal.aborted ? "Stopped by user." : error.message;
      break;
    }
  }
  report.status = status;
  report.finishedAt = new Date().toISOString();
  return report;
}
