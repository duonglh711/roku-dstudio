# Automation and API

[Back to Roku DStudio](../README.md)

The desktop app and command-line runner use the same [scenario engine](../roku/scenario.js). Start DStudio and connect to a test Roku. You can run remote commands and check the active channel without a capture card.

## Run a scenario

Open **Automation**, paste the JSON below, and select **Run test**. This example launches the sideloaded channel, checks its ID, and saves the current screen. It requires a sideloaded build and a live preview. Adjust the wait for your channel's startup time.

```json
{
  "platform": "roku",
  "steps": [
    { "action": "launch", "channelId": "dev" },
    { "action": "wait", "ms": 1000 },
    { "action": "assertApp", "channelId": "dev" },
    { "action": "checkpoint", "id": "details" }
  ]
}
```

<p align="center">
  <img src="screenshots/automation.png" width="690" alt="Automation dialog after running a four-step scenario against a simulated Roku. The checkpoint needs visual review.">
</p>

Select **Report** to download the JSON results. Open **Captures** to inspect the checkpoint. A `REVIEW` result means the runner captured a frame and needs you to verify its contents. A black screen or a frame from the wrong input can still produce this result.

For a test without a video source, remove the `checkpoint` step. To reproduce a long press, add `{ "action": "hold", "key": "Right", "ms": 1200 }` to the steps. Stopping a running test releases the held key.

## Run from a terminal

The terminal command launches Electron, runs the scenario in the desktop window and exits. Close any existing DStudio window first. Replace the example IP with the address of your test device.

```sh
npm run scenario -- examples/home.json 192.168.1.42
```

The [Home example](../examples/home.json) exits the current channel and captures the Roku Home screen. For checkpoints, select the correct capture card in DStudio and enable source restoration before closing the window. Keep the preview visible during the run. Scenarios without checkpoints skip video initialization.

The CLI writes `report.json` and checkpoint images to a new `artifacts/studio-*/` folder. It prints the final status and output directory before exiting. Set `ROKU_IP` to supply the target when you omit the IP argument. Use **Automation → Stop** to cancel a running test.

## Step reference

A scenario contains 1–500 steps. The optional `platform` field accepts `"roku"`. Each step has an `action` and the corresponding fields below.

| Action | Fields and behavior |
| --- | --- |
| `launch` | `channelId` is a string and defaults to `"dev"`. Optional `params` holds deep link parameters such as `{"contentId":"123","mediaType":"movie"}`. |
| `keypress` | `key` is a [supported key name](../roku/scenario.js), such as `Home`, `Right`, `Select`, or `Back`. |
| `hold` | Send `key` down for `ms` (1–30,000), then release it. |
| `text` | `text` accepts 1–256 printable characters. |
| `wait` | Delay for `ms` (0–120,000). The default is 1,000. |
| `assertApp` | Compare `channelId` with the active channel ID. |
| `waitLog` | Wait for a new BrightScript line containing `includes`, ignoring case. Optional `timeout` is in milliseconds and defaults to 5,000. |
| `checkpoint` | Give each checkpoint a unique `id`. Optional `visual` notes describe what to verify. The runner waits up to three seconds for a fresh frame. |

A `waitLog` step reads messages received during the run and skips previously matched lines. A checkpoint with a nonempty `network` list returns `BLOCKED` because DStudio does not evaluate HTTP archive (HAR) files.

| Result | CLI exit code | Meaning |
| --- | ---: | --- |
| `COMPLETED` | 0 | All steps completed without a visual review step. |
| `FAIL` | 1 | An app assertion failed or an expected log line did not arrive in time. |
| `BLOCKED` | 2 | The runner could not complete a step, for example because the preview or log stream was unavailable. |
| `REVIEW` | 3 | Inspect the captured frames against your expectations. |
| `CANCELLED` | 130 | The operator stopped the run. |

## In-app JavaScript API

Use `window.roku` in the DStudio renderer. Wait for `ready` before issuing commands so startup can restore the last Roku and capture source. It resolves to `{ device, preview }` with a device object or `null` and a boolean preview status.

```js
const roku = window.roku;
await roku.ready;
if (roku.getDevice()?.ip !== "192.168.1.42") {
  await roku.connect("192.168.1.42");
}
const report = await roku.run({
  platform: "roku",
  steps: [
    { action: "hold", key: "Right", ms: 1200 },
    { action: "wait", ms: 500 },
    { action: "checkpoint", id: "after-scroll" }
  ]
});
const frame = report.steps.find(step => step.screenshot);
if (frame) {
  const image = await roku.readCapture(frame.screenshot);
  console.log("Captured", frame.id, image.length, "data URL characters");
}
```

| Task | Methods |
| --- | --- |
| Devices | `discover()`, `getDevice()`, `connect(ip)`, `disconnect()` |
| Input | `press(key)`, `hold(key, ms)`, `type(text)` |
| Channels | `apps()`, `active()`, `launch(channelId, params)` |
| Console | `startLogs()`, `stopLogs()`, `getLogs({ source, includes, since })` |
| Media | `screenshot()`, `readCapture(name)`, `startRecording()`, `stopRecording()` |
| Tests | `run(scenario)`, `cancel()` |

`screenshot()` and `readCapture(name)` return data URLs. `stopRecording()` resolves to the saved clip name. `readCapture` looks up current-session previews, so keep the preview in Captures until you finish reading it.
