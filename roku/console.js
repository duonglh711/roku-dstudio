import { connect } from "node:net";
import { lineReader } from "./logs.js";
import { localIP, InputError } from "./protocol.js";

/** Batch redacted BrightScript lines so a busy Roku cannot flood the window with IPC events. */
export function streamConsole(ip, emit) {
  if (!localIP(ip)) throw new InputError("Enter a private IPv4 address on your LAN.");
  const socket = connect({ host: ip, port: 8085 });
  const timeout = setTimeout(() => socket.destroy(), 4000);
  let batch = [], timer;

  /** Deliver the current batch at most one frame later, or earlier if it fills. */
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (batch.length) emit({ lines: batch });
    batch = [];
  }

  socket.setEncoding("utf8");
  socket.on("connect", () => {
    clearTimeout(timeout);
    emit({ connected: true });
  });
  socket.on("data", lineReader(line => {
    batch.push(line);
    if (batch.length >= 256) flush();
    else timer ??= setTimeout(flush, 16);
  }));
  socket.on("error", () => socket.destroy());
  socket.on("close", () => {
    clearTimeout(timeout);
    flush();
    emit({ closed: true });
  });
  return () => socket.destroy();
}
