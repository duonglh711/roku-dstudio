# Development and testing

[Back to Roku DStudio](../README.md) · [Automation and API](automation.md)

## Run locally

Use Node.js 22.12 or newer on Windows or macOS. From the repository root, run `npm ci` once, then `npm start`. The [Electron runtime](https://www.electronjs.org/docs/latest/tutorial/installation) may download on first launch.

Electron loads the packaged HTML directly. The renderer calls desktop services through a sandboxed preload bridge. There is no HTTP listener or user-facing port to configure. A second launch brings the first window forward. Closing the main window quits the app on both platforms. Stop an active recording and wait for the save confirmation before closing.

## Code layout

Start with `desktop/main.js` for the application lifecycle or `renderer/studio.js` for the workspace.

| Area | Where to make changes |
| --- | --- |
| Preview and capture | `renderer/capture.js` owns the active source and reconnection. The modules in `renderer/capture/` handle input selection, playback, quality, screenshots and recording. `renderer/gallery.js` manages previews and downloads. |
| Remote and channels | `renderer/device.js` handles selection and saved devices. `renderer/device/commands.js` orders commands for the selected Roku. `renderer/remote.js` handles keyboard, pointer and text input. `renderer/device/apps.js` and `renderer/channels.js` handle installed channels and shortcuts. |
| Logs | `renderer/console.js` collects events and tracks the paused snapshot. `renderer/console/viewport.js` filters entries and renders visible rows. |
| Desktop bridge | `desktop/preload.cjs` exposes a small set of operations. `desktop/ipc.js` verifies the sender and routes requests to the window's `desktop/studio.js` session. |
| Roku and storage | `roku/` contains the ECP transport, discovery and BrightScript log processing. `desktop/settings.js` validates preferences and `desktop/storage.js` handles disk writes. The in-app and command-line runners use the same scenario engine. |
| Native features | `desktop/window.js` handles permissions and folder actions. `desktop/captures.js` validates media, manages the recording writer and streams saved files through private `capture:` URLs. |

Keep renderer modules independent of Node.js. Add privileged operations to the explicit list in `desktop/studio.js`. The preload bridge never passes Electron events or raw IPC methods to the page.

## Test the app

Run `npm test` for the Node.js suites. They cover local storage, IPC operations, capture lifecycle, discovery, remote input, automation and shutdown.

The optional UI checks use an existing Playwright installation to drive the project's Electron runtime. They use isolated settings and simulated devices by default.

| Command | Coverage |
| --- | --- |
| `node checks/workspace.js` | Preview, capture, clipboard, recording, and automation. Screenshots go to `artifacts/check/`. |
| `node checks/desktop.js` | Desktop startup, simulated recording, folder controls, and shutdown. |
| `node checks/restore.js` | Device discovery on multiple subnets, saved inputs, permissions, and reconnection. |
| `node checks/scenario.js` | Command-line startup, report output, and visual checkpoints. |
| `node checks/hold.js` | Tap, press and hold, release, device changes, and cancellation. |
| `node checks/channels.js` | Per-device shortcuts, editing, pagination, and launch. |
| `node checks/layout.js` | Panel visibility, resizing, and recording during layout changes. |
| `node checks/responsiveness.js` | Log filtering, input latency, and preview performance during capture. |

The optional `--hdmi` flag on the responsiveness check selects a physical capture device with USB ID `534D:2109`. It measures the local preview with simulated Roku commands and logs. It does not open the microphone or save recordings.

## Build a desktop installer

Run the packaging command on the target operating system after installing the desktop dependencies. Both commands write to `dist/` with publishing disabled.

| Host | Command | Output |
| --- | --- | --- |
| Windows | `npm run dist:win` | NSIS installer for x64 and ARM64 |
| macOS | `npm run dist:mac` | Universal DMG for Apple silicon and Intel |

Packaged builds include the runtime. End users do not need a separate Node.js installation. For distribution, see Electron's [code signing and macOS notarization guide](https://www.electronjs.org/docs/latest/tutorial/code-signing).

## Local data

DStudio keeps a settings file for the current OS user.

| Platform | Settings file |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Roku DStudio\settings.json` |
| macOS | `~/Library/Application Support/Roku DStudio/settings.json` |

The file stores up to eight recent devices, capture input IDs and labels, startup preferences, and the save folder. Layout, audio level, channel shortcuts, and capture quality are stored in the Electron profile. Settings previously stored under a localhost origin may need to be set again.

Captures go to `Downloads/Captures` by default. The first video chunk selects the folder for that clip. The main process writes a temporary `.part` file and renames it after the final chunk. While a recording is in progress, the renderer retains the chunks for recovery. If saving fails, download the preview from **Captures** before closing the app.

After a successful save, the gallery keeps a local preview URL and loads the file on demand. Moving, replacing, or deleting the file can make its preview unavailable. Previews belong to the current session. Active recordings never resume automatically on reload.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No Roku found | Verify that both devices are on the same LAN and that **Control by mobile apps** is enabled. Try **Connect by IP**. A manual scan checks each connected LAN adapter's local `/24` or its narrower subnet. |
| Device responds but keys do not work | Check [Roku's ECP requirements](https://developer.roku.com/dev/docs/external-control-api) for the command and the device settings. |
| Video is missing | Select the capture card, grant camera access, and close other apps using the same input. Check the HDMI source separately from the Roku connection. |
| No sound | Grant microphone access, select the capture card's audio input, and click the speaker. A missing audio input still allows video preview. |
| Logs are offline | Check Developer Mode and the sideloaded channel. Click the console status to retry TCP port `8085`. |
| Previous channel icon appears after a reinstall | Open **Apps** and click **Refresh apps** to reload artwork. |
| A CLI checkpoint is blocked | Confirm that the saved capture input is available, source restoration is enabled and the preview is visible. |
