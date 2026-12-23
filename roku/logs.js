/** Mask sensitive values and URL parameters before a line reaches the renderer. */
export function redact(line) {
  return line
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/\b(?:authorization|(?:set-)?cookie|[a-z0-9_-]*(?:token|password|secret|api[_-]?key))["']?\s*[:=].*$/i, "[redacted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/([?&][^?\s=&]+)=([^&\s]*)/g, "$1=[redacted]");
}

/** Reassemble split log lines and discard oversized lines through their next newline. */
export function lineReader(onLine) {
  let buffer = "";
  let skipping = false;
  return chunk => {
    const parts = chunk.split("\n");
    for (const [i, part] of parts.entries()) {
      if (!skipping) buffer += part;
      if (buffer.length > 16384) {
        buffer = "[Long log line omitted]";
        skipping = true;
      }
      if (i < parts.length - 1) {
        if (buffer.trim()) onLine(redact(buffer.trimEnd()));
        buffer = "";
        skipping = false;
      }
    }
  };
}
