// BrinkHash extension of the Stratum V1 session methods, not Bitcoin header encoding.
import { createServer as httpServer } from "node:http";
import { createServer, connect, type Socket } from "node:net";
import { connect as tlsConnect, createServer as tlsServer, type Server as TlsServer } from "node:tls";
import { randomBytes } from "node:crypto";

export type StratumJob = {
  id: string; prefix: string; nonceBase: number; nonceStart: number;
  blockBits: number; shareBits: number; shareWeight: number;
};
type Message = { id?: number | string | null; method?: string; params?: unknown[]; result?: unknown; error?: unknown };
type PoolCall = (path: string, body?: unknown) => Promise<any>;
const addressPattern = /^BRK[0-9a-f]{32}$/;
const MAX_FRAME = 16_384;
const jobValid = (j: any): j is StratumJob => j && typeof j.id === "string" && j.id.length <= 60
  && typeof j.prefix === "string" && j.prefix.length <= 12_000
  && [j.nonceBase, j.nonceStart, j.blockBits, j.shareBits, j.shareWeight].every(Number.isSafeInteger)
  && j.nonceBase >= 0 && j.nonceStart >= 0 && j.shareBits >= 1 && j.shareBits <= j.blockBits && j.blockBits <= 256;
const send = (s: Socket, m: Message) => {
  if (s.destroyed) return;
  if (s.writableLength > 64_000) { s.destroy(); return; }
  s.write(JSON.stringify(m) + "\n");
};
function frames(s: Socket, receive: (m: Message) => void) {
  let buffer = "";
  s.setEncoding("utf8");
  s.on("data", (chunk: string) => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > MAX_FRAME) { s.destroy(); return; }
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      try {
        const m: unknown = JSON.parse(line);
        if (!m || typeof m !== "object" || Array.isArray(m)) throw new Error("Invalid frame");
        receive(m as Message);
      } catch { s.destroy(); return; }
    }
  });
}

/** Uses the canonical online pool for validation and accounting; owns no payout keys or balances. */
export async function startStratumServer(opts: {
  host?: string; port: number; pool: PoolCall; pollMs?: number;
  tls?: { key: string; cert: string };
  /** Bounds for a public listener: all connections, connections from one address, time to authorize. */
  maxConnections?: number; maxPerIp?: number; authorizeMs?: number;
}) {
  const sockets = new Set<Socket>();
  const perIp = new Map<string, number>();
  const counts = { accepted: 0, refused: 0, turnedAway: 0 };
  const maxConnections = opts.maxConnections ?? 64, maxPerIp = opts.maxPerIp ?? maxConnections;
  const accept = (s: Socket) => {
    const ip = s.remoteAddress ?? "";
    if (sockets.size >= maxConnections || (perIp.get(ip) ?? 0) >= maxPerIp) { counts.turnedAway++; s.destroy(); return; }
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    // A connection that never names a payout address must not hold a place.
    const deadline = setTimeout(() => { if (!address) s.destroy(); }, opts.authorizeMs ?? 30_000);
    sockets.add(s); s.setTimeout(120_000, () => s.destroy()); s.on("error", () => {});
    let subscribed = false, address = "", job: StratumJob | null = null, checking = false, submitting = 0;
    const reply = (m: Message, result: unknown, error: unknown = null) => send(s, { id: m.id ?? null, result, error });
    const refresh = async () => {
      if (!address || !subscribed || checking || s.destroyed) return;
      checking = true;
      try {
        const next = await opts.pool(`/job?address=${address}&have=${encodeURIComponent(job?.id ?? "")}`);
        if (!next.same) {
          if (!jobValid(next)) throw new Error("Invalid upstream job");
          job = next;
          send(s, { id: null, method: "mining.set_difficulty", params: [2 ** (job.shareBits - 32)] });
          send(s, { id: null, method: "mining.notify", params: [job, true] });
        }
      } catch {
        // Stop stale work during an upstream outage. Reconnect asks for a fresh job.
        s.destroy();
      } finally { checking = false; }
    };
    const timer = setInterval(() => void refresh(), opts.pollMs ?? 3000);
    s.once("close", () => {
      clearInterval(timer); clearTimeout(deadline); sockets.delete(s);
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left > 0) perIp.set(ip, left); else perIp.delete(ip);
    });
    frames(s, (m) => {
      void (async () => {
        const p = Array.isArray(m.params) ? m.params : [];
        if (m.method === "mining.subscribe") {
          subscribed = true;
          reply(m, [[["mining.notify", "brinkhash-v2"]], "", 0]);
        } else if (m.method === "mining.authorize") {
          if (!subscribed || address || typeof p[0] !== "string") { reply(m, false, [24, "Subscribe first; one address per connection", null]); return; }
          const wanted = p[0].split(".")[0] ?? "";
          if (!addressPattern.test(wanted)) { reply(m, false, [24, "Invalid BRK payout address", null]); return; }
          address = wanted; reply(m, true); await refresh();
        } else if (m.method === "mining.submit") {
          if (!address || !job || p[0] !== address) { reply(m, false, [24, "Not authorized", null]); return; }
          if (p[1] !== job.id) { reply(m, false, [21, "Stale job", null]); return; }
          const nonce = p[2];
          if (!Number.isSafeInteger(nonce) || typeof nonce !== "number" || nonce < 0) { reply(m, false, [20, "Invalid nonce", null]); return; }
          if (submitting >= 8) { reply(m, false, [20, "Too many pending shares", null]); return; }
          const submittedJob = job.id;
          submitting++;
          try {
            const result = await opts.pool("/share", { jobId: submittedJob, address, nonce });
            counts.accepted++; reply(m, result);
            if (result.block && job?.id === submittedJob) { job = null; await refresh(); }
          } catch { counts.refused++; reply(m, false, [23, "Share refused by the pool", null]); }
          finally { submitting--; }
        } else reply(m, null, [20, "Unsupported method", null]);
      })().catch(() => s.destroy());
    });
  };
  const server = opts.tls ? tlsServer({ ...opts.tls, minVersion: "TLSv1.2" }, accept) : createServer(accept);
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(opts.port, opts.host ?? "127.0.0.1", () => { server.off("error", reject); resolve(); }); });
  return { server, port: (server.address() as { port: number }).port,
    /** Swaps in a renewed certificate; connected miners keep working. */
    reloadTls: (tls: { key: string; cert: string }) => { if (opts.tls) (server as TlsServer).setSecureContext(tls); },
    stats: () => ({ connections: sockets.size, addresses: perIp.size, ...counts }),
    close: async () => { for (const s of sockets) s.destroy(); await new Promise<void>((r) => server.close(() => r())); } };
}

/** Asks a running server for work the way a miner would. Certificates are checked normally. */
export function checkStratum(endpoint: string, address?: string, ca?: string) {
  // A full Stratum link, or just host:port, which means an encrypted connection.
  const parts = /^(?:stratum\+(ssl|tcp):\/\/)?([^:/\s]+):(\d{1,5})\/?$/.exec(endpoint);
  if (!parts) throw new Error("Give the server as host:port, for example stratum.example.com:3333");
  if (address !== undefined && !addressPattern.test(address)) throw new Error("Invalid BRK address");
  const secure = parts[1] !== "tcp", host = parts[2] ?? "", target = { host, port: Number(parts[3]) };
  const s: Socket = secure ? tlsConnect({ ...target, servername: host, ...(ca ? { ca } : {}) }) : connect(target);
  return new Promise<{ secure: boolean; job: StratumJob | null }>((resolve, reject) => {
    const timer = setTimeout(() => { s.destroy(); reject(new Error("No answer within 10 seconds")); }, 10_000);
    const end = (settle: () => void) => { clearTimeout(timer); settle(); s.destroy(); };
    s.once("error", (e: Error) => end(() => reject(e)));
    s.once("close", () => end(() => reject(new Error("The server closed the connection"))));
    s.once(secure ? "secureConnect" : "connect", () => send(s, { id: 1, method: "mining.subscribe", params: ["brinkcoin-check"] }));
    frames(s, (m) => {
      if (m.id === 1) {
        if (m.error) end(() => reject(new Error("Subscription refused")));
        else if (!address) end(() => resolve({ secure, job: null }));
        else send(s, { id: 2, method: "mining.authorize", params: [address, "x"] });
      } else if (m.id === 2 && m.result !== true) end(() => reject(new Error("Authorization refused")));
      else if (m.method === "mining.notify") { const job = m.params?.[0]; if (jobValid(job)) end(() => resolve({ secure, job })); }
    });
  });
}

/** A private loopback adapter lets the unchanged GPU and CPU mining paths use Stratum. */
export async function startStratumBridge(endpoint: string, address: string) {
  const url = new URL(endpoint);
  if (!["stratum+tcp:", "stratum+ssl:"].includes(url.protocol) || !url.hostname || !url.port || !addressPattern.test(address)) throw new Error("Use stratum+tcp://host:port or stratum+ssl://host:port and a BRK address");
  let socket: Socket | null = null, job: StratumJob | null = null, sequence = 0;
  const pending = new Map<number, { resolve(v: any): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  const call = (method: string, params: unknown[]) => new Promise<any>((resolve, reject) => {
    if (!socket || socket.destroyed || pending.size >= 8) { reject(new Error("Stratum disconnected or busy")); return; }
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("Stratum response timed out")); }, 10_000);
    pending.set(id, { resolve, reject, timer }); send(socket, { id, method, params });
  });
  const open = async () => {
    if (socket && !socket.destroyed) return;
    job = null;
    const s = url.protocol === "stratum+ssl:" ? tlsConnect({ host: url.hostname, port: Number(url.port), servername: url.hostname }) : connect({ host: url.hostname, port: Number(url.port) });
    socket = s;
    s.on("error", () => {});
    s.setTimeout(120_000, () => s.destroy());
    s.on("close", () => { if (socket === s) { socket = null; job = null; } for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error("Stratum disconnected")); } pending.clear(); });
    frames(s, (m) => {
      if (m.method === "mining.notify") {
        const next = m.params?.[0]; if (!jobValid(next)) { s.destroy(); return; } job = next;
      } else if (typeof m.id === "number") {
        const p = pending.get(m.id); if (!p) return; pending.delete(m.id); clearTimeout(p.timer);
        if (m.error) p.reject(new Error("Stratum refused the request")); else p.resolve(m.result);
      }
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { s.destroy(); reject(new Error("Stratum connection timed out")); }, 8000);
      const fail = (e: Error) => { clearTimeout(timer); reject(e); };
      s.once("error", fail);
      s.once(url.protocol === "stratum+ssl:" ? "secureConnect" : "connect", () => { clearTimeout(timer); s.off("error", fail); resolve(); });
    });
    await call("mining.subscribe", ["Brinkcoin"]);
    if (await call("mining.authorize", [address, "x"]) !== true) throw new Error("Stratum authorization refused");
  };
  const token = randomBytes(20).toString("hex");
  const server = httpServer((req, res) => {
    void (async () => {
      const path = new URL(req.url ?? "/", "http://localhost");
      if (path.pathname === `/${token}/job` && req.method === "GET") {
        await open();
        if (!job) throw new Error("Waiting for Stratum work");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(path.searchParams.get("have") === job.id ? { same: true } : job));
      } else if (path.pathname === `/${token}/share` && req.method === "POST") {
        let text = "";
        for await (const chunk of req) { text += chunk; if (text.length > 2000) throw new Error("Request too large"); }
        const b = JSON.parse(text);
        if (b.address !== address || typeof b.jobId !== "string" || !Number.isSafeInteger(b.nonce)) throw new Error("Invalid share");
        res.setHeader("content-type", "application/json"); res.end(JSON.stringify(await call("mining.submit", [address, b.jobId, b.nonce])));
      } else { res.statusCode = 404; res.end(); }
    })().catch((e: Error) => { res.statusCode = 400; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ error: e.message })); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/${token}`,
    close: async () => { socket?.destroy(); await new Promise<void>((r) => server.close(() => r())); } };
}