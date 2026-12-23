import { isIPv4 } from "node:net";

export class InputError extends Error {}

/** Accept private or link-local IPv4 addresses for Roku operations. */
export function localIP(ip) {
  if (typeof ip !== "string" || !isIPv4(ip)) return false;
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** Decode numeric and predefined XML entities from a text field. */
function decode(value = "") {
  return value.trim().replace(/&(amp|lt|gt|quot|apos|#x[\da-f]+|#\d+);/gi, (_, code) => {
    if (code.startsWith("#")) {
      const n = Number(code.slice(1).replace(/^x/i, "0x"));
      return n <= 0x10ffff ? String.fromCodePoint(n) : "�";
    }
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[code];
  });
}

/** Read only the device fields used by the remote without resolving external XML entities. */
export function deviceInfo(xml, ip) {
  if (!/<device-info\b[^>]*>/i.test(xml)) throw new Error("No Roku device information returned.");
  // Read a single device-info element and decode its text.
  const field = name => decode(xml.match(new RegExp("<" + name + ">([^<]*)</" + name + ">", "i"))?.[1]);
  const model = field("model-name");
  if (!model && !field("serial-number")) throw new Error("Invalid Roku device information.");
  return {
    ip, model, name: field("user-device-name") || field("friendly-device-name") || model || "Roku",
    number: field("model-number"), serial: field("serial-number"),
    region: field("model-region") || field("country"), os: field("software-version"),
    build: field("software-build"), network: field("network-type"), power: field("power-mode"),
    developer: field("developer-enabled") === "true"
  };
}

/** Parse installed and active channel responses into the same record format. */
export function appList(xml) {
  if (!/<(apps|active-app)\b/i.test(xml)) throw new Error("Unexpected channel response.");
  return Array.from(xml.matchAll(/<app\b([^>]*)>([^<]*)<\/app>/gi), ([, attrs, label]) => ({
    id: decode(attrs.match(/\bid=["']([^"']+)["']/i)?.[1]),
    version: decode(attrs.match(/\bversion=["']([^"']+)["']/i)?.[1]),
    name: decode(label)
  })).filter(app => app.id);
}

/** Validate a channel ID before inserting it into a Roku request path. */
export function checkChannelId(channelId) {
  if (typeof channelId !== "string" || !/^[\w-]{1,64}$/.test(channelId)) {
    throw new InputError("Enter a channel ID, for example dev.");
  }
}

/** Identify supported raster image types from their file signatures. */
export function rasterMime(data) {
  if (data.toString("hex", 0, 8) === "89504e470d0a1a0a") return "image/png";
  if (data.toString("hex", 0, 3) === "ffd8ff") return "image/jpeg";
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
}

/** Return verified channel artwork with its detected media type. */
export function iconData(data) {
  const mime = rasterMime(data);
  if (!mime) throw new Error("Channel artwork unavailable.");
  return { mime, data };
}

/** Build a channel launch path with validated and URL-encoded parameters. */
export function launchPath({ channelId = "dev", params = {} }) {
  checkChannelId(channelId);
  if (!params || typeof params !== "object" || Array.isArray(params) ||
      !Object.values(params).every(v => ["number", "string", "boolean"].includes(typeof v))) {
    throw new InputError("Use simple key/value pairs for deep links.");
  }
  const query = new URLSearchParams(Object.entries(params)).toString();
  if (query.length > 4096) throw new InputError("Deep link too long.");
  return "launch/" + channelId + (query ? "?" + query : "");
}
