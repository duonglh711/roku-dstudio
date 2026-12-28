<p align="center">
  <img src="desktop/mark.png" width="72" alt="">
</p>

<h1 align="center">Roku DStudio</h1>

<p align="center">
  <strong><a href="https://github.com/duonglh711/roku-dstudio/releases/latest">Download the latest release for Windows and macOS</a></strong>
</p>

<p align="center">
  Roku DStudio is a desktop app for controlling Roku devices and testing channels.<br>
  <strong>Use your PC or MacBook keyboard as a Roku remote.</strong> Launch channels and follow live BrightScript logs.<br>
  Connect an HDMI capture card to preview video with sound, record clips, and take screenshots.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#connect-a-roku-and-select-a-source">Device setup</a> ·
  <a href="#keyboard-shortcuts">Keyboard controls</a> ·
  <a href="docs/automation.md">Automation &amp; API</a> ·
  <a href="LICENSE">MIT license</a>
</p>

![Roku DStudio showing a 1080p channel preview, remote with four pinned channels, and live BrightScript logs](docs/screenshots/workspace.png)

*Screenshots show the running app with simulated devices, a sample video feed, and example logs.*

## Quick start

**Control your Roku over the local network without a capture card.** Once connected, keep DStudio in focus and try the [keyboard shortcuts](#keyboard-shortcuts). Hold <kbd>→</kbd> to scroll through a row, press <kbd>Enter</kbd> or <kbd>Return</kbd> to select, and press <kbd>Esc</kbd> to go back.

**For live video, audio, recording, and screenshots, connect a USB HDMI capture card.** Follow the [device setup guide](#connect-a-roku-and-select-a-source) to connect the cables and select the inputs.

To read BrightScript logs, enable Developer Mode and run a sideloaded channel.

### Run on Windows or macOS

Open the [latest release](https://github.com/duonglh711/roku-dstudio/releases/latest) and choose the `.exe` for Windows x64 or ARM64, or the universal `.dmg` for Apple silicon or Intel Macs. The installers include Electron. Windows and macOS may show a warning because the builds have no publisher certificate.

To run from source, use Node.js 22.12 or newer. From the project directory, run the following commands.

```sh
npm ci
npm start
```

Roku DStudio opens in a single Electron window. The app loads its files locally and connects directly to your Roku. You do not need Chrome or a separate server. Closing the window stops the app and releases the capture card. `npm run desktop` is also supported.

Turn on **Settings → Always on top** to keep Roku DStudio visible while you work in another app.

## Connect a Roku and select a source

<p align="center">
  <strong>Roku</strong> → HDMI → <strong>Capture card</strong> → USB → <strong>PC or MacBook</strong>
</p>

1. **Find your Roku.** Connect the computer and Roku to the same network. On the Roku, set **Settings → System → Advanced system settings → Control by mobile apps** to **Enabled**. Click **Scan devices** and select a result, or use **Connect by IP**.
2. **Connect the capture card.** Connect the Roku’s HDMI output to the card’s **HDMI IN** port. Plug the card’s USB cable into your PC or MacBook.
3. **Start the preview.** Click **Select source**, allow camera access, and choose the capture card as the video input. For sound, allow microphone access and select the card’s audio input too. Click **Start preview**, then click the speaker icon to unmute.

<p align="center">
  <img src="docs/screenshots/devices.png" width="41%" alt="Roku Ultra and Roku Express discovered on two local subnets, with a manual IP field">
  &nbsp;
  <img src="docs/screenshots/source.png" width="55%" alt="Capture source dialog with a USB HDMI video input and its digital audio input selected">
</p>

**Scan devices** checks Ethernet and Wi-Fi, including the local IPv4 range of each connected adapter. Results appear as devices respond. The app can remember your last Roku and capture source independently. Change either startup preference in **Settings**.

> [!TIP]
> The remote and video inputs are independent. If you have several Roku devices, press an arrow key and check that focus moves on the screen you are watching.

## Remote and channel shortcuts

Drag the divider on the left edge of **Remote** to adjust its width. Drag right to make it narrower or left to make it wider. DStudio remembers the width for both **Remote** and **Apps**. Double-click the divider to restore the default.

**Press and hold.** Tap a button to move once, or hold it with a mouse, touch, or keyboard to scroll through a long row. The button lights up while held. Release to stop. DStudio also releases the key when the window loses focus or after 30 seconds. Key repeat depends on the Roku and channel.

**Pin a channel.** Open **Apps** and click the star next to a channel, or choose **Add channel shortcut** on the remote. Click a tile to launch it. Use the pencil to rename, replace, or remove a shortcut. Each Roku has its own shortcuts, with four tiles per page.

<p align="center">
  <img src="docs/screenshots/press-and-hold.png" width="37%" alt="Remote showing the Right button held down and four channel shortcuts">
  &nbsp;
  <img src="docs/screenshots/channel-shortcuts.png" width="57%" alt="Channel shortcut editor with four pinned channels and a fifth ready to add">
</p>

- **Test a deep link.** In **Apps**, launch a channel by ID, including `dev` for a sideloaded build. Try parameters such as `contentId=123&mediaType=movie` in a channel that handles them.
- **Enter text.** Paste a search term into **Send text to Roku**, or enable **Send text as I type** in **Settings** to send edits as you type.

## Follow BrightScript logs

The console streams [BrightScript output](https://developer.roku.com/dev/docs/debugging) on TCP port `8085` alongside remote commands and capture events. Press **Ctrl+K** or **⌘K** to search. Filter by source or severity, pause the display, then copy or download the matching lines.

![Console filtered by Player, showing playback events and a low-buffer warning](docs/screenshots/logs.png)

The console retains the latest 5,000 entries. Pausing freezes the display while new messages continue to arrive. Click the connection status in the lower-left corner to reconnect, or expand the console to inspect a longer trace.

Drag the divider above **Console** to adjust its height. Double-click the divider to restore the automatic layout. Choose a smaller **Font** next to **Auto-scroll** to fit more lines, or select **Auto** to follow the window size. DStudio remembers these choices when you reopen it.

## Capture screenshots and video

- **Screenshot** saves a PNG, JPEG, or WebP image and copies a PNG to the clipboard when permitted.
- **Record** writes video in chunks while you work. Click **Stop** to finish the WebM or MP4 file. Clips stop automatically at about 512 MiB. Wait for the save confirmation before closing the app.
- **Captures** loads previews from saved files as you browse. Files go to `Downloads/Captures` by default. Enter a full path or use **Choose folder**. **Open folder** opens File Explorer or Finder. Use **Save a copy** to export a file. Removing a preview leaves the saved file on disk.
- **Capture quality** opens from the resolution label. Choose a resolution up to 4K, a frame rate up to 60 fps, and a recording bitrate. The capture card and driver determine the actual output.
- **Audio monitoring** starts muted on first use. Click the speaker to mute or unmute, or adjust the slider from 10% to 400%. Preview volume leaves the recorded audio level unchanged.

## Keyboard shortcuts

Keyboard controls work while the app has focus, even when the **Remote** panel is hidden. Use the **Keyboard shortcuts** checkbox in **Settings** to turn them on or off.

To change a capture shortcut, open **Settings → Keyboard shortcuts**, click the key combination next to **Screenshot** or **Record / stop**, then press the new keys. Changes are saved automatically. Choose **Reset defaults** to restore both shortcuts.

| Action | Key |
| --- | --- |
| Navigate | **←** **↑** **↓** **→** · Hold to scroll |
| Select (OK) | **Enter** on PC or **Return** on MacBook |
| Back | **Esc** or **Backspace** |
| Go to Roku Home | **Home** |
| Play or pause | **Space** |
| Rewind or fast-forward | **[** or **]** |
| Options | **\*** |
| Take a screenshot | **Ctrl+S** |
| Start or stop recording | **Ctrl+R** |
| Toggle fullscreen | **F** |
| Search logs | **Ctrl+K** on Windows or **⌘K** on macOS |

Shortcuts pause while you type or use a dialog. **Esc** closes a dialog, exits fullscreen, or collapses an expanded console before sending Back to the Roku.

## Automate a test

Open **Automation** to run JSON steps, check the active channel, wait for a log message, or capture a frame for review. The [Home example](examples/home.json) sends the Home key and takes a screenshot, so it leaves the current channel.

See the [automation and API guide](docs/automation.md) for a runnable example, step formats, CLI exit codes, and the in-app JavaScript API.

## Development

Run `npm test` for the Node.js tests. They use simulated devices and need no capture hardware. See [development and testing](docs/development.md) for optional Electron checks, desktop packaging, and local data locations.

## License

[MIT](LICENSE) © 2026 Duong Le. The [Lucide and Feather icon notices](renderer/lucide-LICENSE.txt) apply to the bundled icons.

Roku DStudio is an independent project and is not affiliated with or endorsed by Roku, Inc. See Roku's [External Control Protocol documentation](https://developer.roku.com/dev/docs/external-control-api) for command requirements and usage restrictions.
