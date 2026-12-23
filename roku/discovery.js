import dgram from "node:dgram";
import { networkInterfaces } from "node:os";
import { localIP } from "./protocol.js";
import { probe } from "./ecp.js";

/** Build a Roku ECP search packet with optional SSDP headers. */
function searchRequest(...headers) {
  return [
    "M-SEARCH * HTTP/1.1", "Host: 239.255.255.250:1900", 'Man: "ssdp:discover"',
    ...headers, "ST: roku:ecp", "", ""
  ].join("\r\n");
}

/** Recognize successful responses that advertise the Roku control service. */
export function isRokuReply(data) {
  return /^HTTP\/1\.[01] 200\b/i.test(data) && /^ST:\s*roku:ecp\s*$/im.test(data);
}

/** Listen for Roku replies on one LAN adapter for a bounded interval. */
function listen(address, onReply) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    const timer = setTimeout(() => finish(), 2100);
    let done = false, retry;

    /** Close the socket and clear both timers exactly once. */
    function finish(error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(retry);
      socket.close();
      if (error) reject(error);
      else resolve();
    }
    socket.on("error", finish);
    socket.on("message", (data, peer) => {
      // Use the responder's address, never a URL supplied in a discovery packet.
      if (isRokuReply(data.toString())) onReply(peer.address);
    });
    socket.bind(0, address, () => {
      try {
        socket.setMulticastInterface(address);
        socket.setMulticastTTL(1);
        // Send the discovery packet through this adapter and propagate socket errors.
        const send = packet => socket.send(packet, 1900, "239.255.255.250", error => {
          if (error) finish(error);
        });
        send(searchRequest("MX: 1"));
        // Retry with the shorter M-SEARCH shown in Roku's ECP documentation.
        retry = setTimeout(send, 750, searchRequest());
      } catch (error) { finish(error); }
    });
  });
}

/** Select local IPv4 addresses while skipping internal and virtual adapters. */
function lanAddresses(interfaces) {
  const virtual = /^(vEthernet|docker|veth|virbr|vmnet|vboxnet|utun|tun\d|tap\d|tailscale)|VMware|VirtualBox|Hyper-V|WireGuard|VPN/i;
  return Object.entries(interfaces).flatMap(([name, entries]) =>
    virtual.test(name) ? [] : entries.filter(entry => !entry.internal && localIP(entry.address)));
}

/** Run discovery per adapter and tolerate individual multicast failures. */
async function searchNetwork(onReply, addresses) {
  const scans = await Promise.allSettled(addresses.map(({ address }) => listen(address, onReply)));
  if (!scans.some(scan => scan.status === "fulfilled")) {
    throw new Error("Local discovery unavailable. Check your network or enter an IP manually.");
  }
}

/** List hosts on each local /24 or narrower network, excluding this computer. */
function localRokuNetworks(addresses) {
  const own = new Set(addresses.map(entry => entry.address));
  const networks = new Map();
  for (const { address, cidr } of addresses) {
    const prefix = Number(cidr?.split("/")[1]);
    if (address.startsWith("169.254.") || !Number.isInteger(prefix) || prefix < 1 || prefix > 30) continue;
    const bits = Math.max(24, prefix);
    const size = 2 ** (32 - bits);
    const base = address.slice(0, address.lastIndexOf(".") + 1);
    const first = Math.floor(Number(address.slice(base.length)) / size) * size;
    const hosts = [];
    for (let i = first + 1; i < first + size - 1; i++) {
      if (!own.has(base + i)) hosts.push(base + i);
    }
    networks.set(base + first + "/" + bits, hosts);
  }
  return networks;
}

/** Merge live device checks from saved addresses, multicast and optional subnet discovery. */
export async function discover({ knownIPs = [], info = probe, search = searchNetwork,
  interfaces = networkInterfaces(), subnets = false, onProgress } = {}) {
  // Multicast can be blocked even while the same Roku answers ECP over HTTP.
  // Only a live device-info response counts, never the saved device record.
  const probes = new Map();
  const devices = [];
  const addresses = lanAddresses(interfaces);
  const networks = subnets ? localRokuNetworks(addresses) : new Map();
  const ranges = [...networks.values()];
  // Interleave networks so a slow Ethernet adapter cannot delay Wi-Fi results.
  const targets = new Set();
  for (let i = 0; ranges.some(range => i < range.length); i++) {
    for (const range of ranges) if (i < range.length) targets.add(range[i]);
  }
  const total = targets.size;
  let checked = 0;
  // Send a progress snapshot that cannot change as more devices respond.
  const report = () => onProgress?.({ networks: [...networks.keys()], checked, total, devices: [...devices] });

  /** Share one device-info request per address across discovery methods. */
  function check(ip, timeout) {
    if (!probes.has(ip)) {
      const task = info(ip, timeout).then(device => {
        if (device) {
          devices.push(device);
          report();
        }
      }, () => {});
      probes.set(ip, task);
    }
    return probes.get(ip);
  }
  let priorityCount = 0;

  /** Give saved addresses and live replies an early chance to respond. */
  function priority(ip) {
    if (!localIP(ip) || probes.has(ip) || priorityCount >= 48) return;
    priorityCount++;
    check(ip, 2000);
  }
  const queue = targets.values();

  /** Consume the shared address iterator and report progress in batches. */
  async function worker() {
    for (const ip of queue) {
      await check(ip, 500);
      if (++checked % 24 === 0 || checked === total) report();
    }
  }
  report();
  knownIPs.forEach(priority);
  const workers = Array.from({ length: Math.min(24, total) }, worker);
  let networkError;
  try { await search(priority, addresses); } catch (error) { networkError = error; }
  await Promise.all(workers);
  await Promise.all(probes.values());
  if (!devices.length && networkError && !total) throw networkError;
  return devices;
}
