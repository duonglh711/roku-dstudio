/** Keep native prompts separate from Chromium's automatic media requests. */
export function createMediaAccess(preferences) {
  const requests = new Map();

  function granted(type) {
    const device = type === "video" ? "camera" : type === "audio" ? "microphone" : null;
    return !!device && preferences.getMediaAccessStatus(device) === "granted";
  }

  async function allow(device, prompt) {
    const status = preferences.getMediaAccessStatus(device);
    if (status === "granted") return true;
    if (!prompt || status !== "not-determined") return false;
    // Share in-flight requests and never re-prompt in this session if macOS
    // fails to retain a decision. Only the current OS status authorizes access.
    if (!requests.has(device)) {
      requests.set(device, preferences.askForMediaAccess(device).catch(() => false));
    }
    return await requests.get(device) && preferences.getMediaAccessStatus(device) === "granted";
  }

  /** Only explicit actions in the source picker may prompt, one permission at a time. */
  async function access({ video, audio, prompt = false }) {
    const camera = video === true && await allow("camera", prompt === true);
    const microphone = audio === true && (!video || camera) && await allow("microphone", prompt === true);
    return { camera, microphone };
  }

  return { granted, access };
}
