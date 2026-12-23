import assert from "node:assert/strict";
import { entry, launch } from "./electron.js";

const real = process.argv.includes("--hdmi");

/** Write a numbered burst of simulated Roku log events. */
function emit(first, count) {
  const batch = [];
  for (let n = first; n < first + count; n++) {
    const message = (n % 10 ? "Playback" : "Error") + " · SceneGraph · " + n + " " +
      (n % 19 ? "position changed" : "Wrapped log ".repeat(27));
    batch.push(message);
  }
  return desktop.emit(batch);
}

const desktop = await launch("responsiveness", { real });
try {
  const { page } = desktop;

  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(entry);
  await page.evaluate(() => window.roku.connect("192.168.1.23"));
  await page.waitForSelector("#stream.online");
  await page.click("#choose");
  await page.waitForSelector("#start-video:enabled");
  if (real) {
    const card = await page.evaluate(() => [...document.querySelector("#camera").options]
      .find(o => /534d:2109/i.test(o.textContent))?.value);
    assert.ok(card && card !== "default", "No exact HDMI capture input. No media opened.");
    await page.selectOption("#camera", card);
  }
  assert.equal(await page.inputValue("#microphone"), "");
  await page.click("#start-video");
  await page.waitForSelector("#video");
  await page.evaluate(() => {
    const video = document.getElementById("video");
    // Use a monotonic clock for latency measurements.
    const clock = () => performance.now();
    const tasks = [];
    new PerformanceObserver(list => {
      for (const t of list.getEntries()) tasks.push(Math.round(t.duration));
    }).observe({ type: "longtask" });
    // Measure preview frames and long tasks while the supplied workload runs.
    window.sample = async work => {
      const frames = [], gaps = [];
      let callback;
      // Collect frame timing information from the active preview.
      const tick = (_, meta) => {
        if (frames.length) gaps.push(meta.presentationTime - frames.at(-1).presentationTime);
        frames.push(meta);
        callback = video.requestVideoFrameCallback(tick);
      };
      callback = video.requestVideoFrameCallback(tick);
      tasks.length = 0;
      const start = clock();
      const stats = await work();
      const duration = clock() - start;
      video.cancelVideoFrameCallback(callback);
      const first = frames[0], last = frames.at(-1);
      const frameDelta = last.presentedFrames - first.presentedFrames;
      return {
        ...stats, duration: Math.round(duration),
        resolution: [video.videoWidth, video.videoHeight], trackFps: video.srcObject.getVideoTracks()[0].getSettings().frameRate,
        presentedFps: +(frameDelta * 1000 / (last.presentationTime - first.presentationTime)).toFixed(1),
        maxObservedFrameGap: Math.round(Math.max(...gaps)), longTasks: tasks.slice(), frames: frameDelta
      };
    };
  });
  const idle = await page.evaluate(() => window.sample(() => new Promise(resolve => setTimeout(resolve, 1200))));
  console.log("Preview", real ? "HDMI" : "simulated", idle);
  const switchMs = await page.evaluate(async () => {
    const start = performance.now();
    for (let i = 0; i < 3; i++) {
      document.getElementById("apps-tab").click();
      document.getElementById("remote-tab").click();
    }
    await window.roku.press("Right");
    return Math.round(performance.now() - start);
  });
  console.log("After three Apps → Remote switches, Right acknowledged (ms)", switchMs);
  await page.waitForSelector("#app-list button", { state: "attached" });
  assert.equal((await desktop.get("calls")).map(c => c.path).filter(p => p.startsWith("query/")).length, 2);
  await page.click("#clear");
  const start = performance.now();
  await emit(0, 6000);
  await page.waitForFunction(() => document.getElementById("count").textContent === "5000" &&
    document.getElementById("lines").textContent.includes("5999 "));
  console.log("6000 streamed logs until latest visible (ms)", Math.round(performance.now()-start));
  const search = await page.evaluate(async () => {
    const query = document.getElementById("search"), lines = document.getElementById("lines");
    const samples = [];
    for (const str of ["p","pl","pla","play","playb","playba","playbac","playback","error","5999 ",""]) {
      await new Promise(requestAnimationFrame);
      const start = performance.now();
      query.value = str;
      query.dispatchEvent(new Event("input", { bubbles: true }));
      // Include the synchronous cost of laying out results, independent of the automation round trip.
      void lines.scrollHeight;
      samples.push(Math.round(10 * (performance.now() - start)) / 10);
    }
    return { samples, rendered: lines.querySelectorAll(".entry").length };
  });
  console.log("Filter and layout (ms)", search);
  assert.ok(search.rendered < 100);
  await page.click("#pause");
  const frozen = await page.locator("#lines").textContent();
  await emit(6000, 100);
  await page.waitForFunction(() => window.roku.getLogs({ includes: "6099 " }).length);
  assert.equal(await page.locator("#lines").textContent(), frozen);
  await page.click("#pause");
  await page.selectOption("#filter","Error");
  await page.click("#copy");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copied.split("\n").length, 500);
  await page.selectOption("#filter","");
  // Exercise wrapped rows and log rotation while the user reads older messages.
  await page.click("#expand");
  // Scroll to a fraction of the log history and wait for rendering.
  const jump = fraction => page.evaluate(async fraction => {
    const lines = document.getElementById("lines");
    lines.scrollTop = fraction * lines.scrollHeight;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const { top, bottom } = lines.getBoundingClientRect();
    const visible = [...lines.querySelectorAll(".entry")].filter(row => {
      const rect = row.getBoundingClientRect();
      return rect.bottom > top && rect.top < bottom;
    });
    return visible.map(row => Number(row.dataset.id));
  }, fraction);
  const first = await jump(0);
  assert.equal(first[0], await page.evaluate(() => window.roku.getLogs()[0].id));
  const middle = await jump(0.55);
  assert.ok(middle.length > 5);
  await emit(6100, 250);
  await page.waitForFunction(() => window.roku.getLogs({ includes: "6349 " }).length);
  await page.waitForTimeout(60);
  assert.ok(await page.locator('.entry[data-id="' + middle[1] + '"]').count());
  const end = await jump(1);
  assert.equal(end.at(-1), await page.evaluate(() => window.roku.getLogs().at(-1).id));
  await page.click("#expand");
  // Keep physical previews local. Only synthetic video participates in the disk workload.
  if (!real) {
    const keys = Array.from({length: 30}, (_, i) => ["Left","Up","Down","Right","Select"][i%5]);
    let counter = 6350;
    const flood = setInterval(() => { emit(counter, 25); counter += 25; }, 50);
    let combined;
    try {
      combined = await page.evaluate(async keys => window.sample(async () => {
        // Pause the simulated workload for the requested interval.
        const wait = ms => new Promise(r => setTimeout(r,ms));
        const screenshots = [], remote = [];
        window.roku.startRecording();
        await Promise.all([
          (async () => {
            for (const key of keys) {
              const t = performance.now();
              await window.roku.press(key);
              remote.push(Math.round(performance.now() - t));
              await wait(42);
            }
          })(),
          (async () => {
            for (let i = 0; i < 4; i++) {
              await wait(330);
              const t = performance.now();
              const image = await window.roku.screenshot();
              if (!image.startsWith("data:image/png") || image.length < 1000) throw new Error("Invalid screenshot");
              screenshots.push(Math.round(performance.now() - t));
            }
          })()
        ]);
        const stopping = performance.now();
        await window.roku.stopRecording();
        const stopMs = Math.round(performance.now() - stopping);
        remote.sort((a,b) => a-b);
        return { remoteMedian: remote[15], remoteP95: remote[28], screenshots, stopMs };
      }), keys);
    } finally { clearInterval(flood); }
    console.log("Recording + 4 screenshots + 30 keys + 500 logs/s", combined);
    const parts = await desktop.get("parts");
    console.log("Recording writes (bytes)", parts);
    assert.ok(parts.length >= 2 && parts.at(-1).final);
    assert.ok(parts[0].bytes > 0 && parts.every(part => Number.isFinite(part.bytes)));
    assert.deepEqual((await desktop.get("calls")).map(c => c.path).filter(p => p.startsWith("keypress/")).slice(1), keys.map(key => "keypress/" + key));
    await page.click("#captures");
    await page.waitForFunction(() => document.querySelector("#files video")?.readyState >= 1);
    assert.match(await page.locator("#files video").getAttribute("src"), /^capture:\/\/local\//);
    assert.equal(await page.locator("#files img").count(), 4);
    // Measure decoded and dropped frames during gallery playback.
    const playback = () => page.evaluate(async () => {
      const clip = document.querySelector("#files video");
      clip.muted = true;
      const baseline = clip.getVideoPlaybackQuality();
      await clip.play();
      await new Promise(r => setTimeout(r, 300));
      const startup = clip.getVideoPlaybackQuality();
      await new Promise(r => setTimeout(r, 1350));
      const { droppedVideoFrames, totalVideoFrames } = clip.getVideoPlaybackQuality();
      return {
        seconds: +clip.currentTime.toFixed(2),
        totalVideoFrames: totalVideoFrames - baseline.totalVideoFrames,
        droppedVideoFrames: droppedVideoFrames - baseline.droppedVideoFrames,
        droppedAfterStartup: droppedVideoFrames - startup.droppedVideoFrames
      };
    });
    const immediate = await playback();
    console.log("Play immediately at metadata", immediate);
    assert.ok(immediate.seconds > 0.5 && immediate.totalVideoFrames > 5);
    await page.click("#gallery .close");
    await page.click("#captures");
    await page.waitForFunction(() => document.querySelector("#files video")?.readyState >= 3);
    const ready = await playback();
    console.log("Play after gallery loads", ready);
    assert.ok(ready.seconds > 0.5 && ready.totalVideoFrames > 5);
    await page.click("#gallery .close");
    await page.waitForSelector("#files video", { state: "detached" });
  }
  if (real) {
    for (const height of [720, 2160, 1080]) {
      await page.click("[data-open=quality]");
      await page.selectOption("#height", String(height));
      await page.click("#quality-form button");
      await page.waitForSelector("#quality", { state: "hidden" });
      await page.waitForTimeout(400);
      const measure = await page.evaluate(() => window.sample(() => new Promise(resolve => setTimeout(resolve, 950))));
      console.log("Requested", height, "actual", measure.resolution, "fps", measure.presentedFps);
      assert.equal(await page.textContent("#resolution"), measure.resolution[1] + "p");
    }
  }
  await page.click("#change-source");
  await page.click("#stop-video");
  assert.deepEqual(errors, []);
  console.log("Media, command order, pause/resume and filtered copy passed.");
} finally {
  await desktop.close();
}
