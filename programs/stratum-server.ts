// The public Brinkcoin Stratum server: only this file and stratum.ts, so the program
// contains no wallet code and can neither create, read nor send a private wallet key.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { POOL_URL } from "../src/lib/site";
import { checkStratum, startStratumServer } from "./stratum";

const HELP = `Brinkcoin public Stratum server (BrinkHash). Holds no wallet and no wallet key.

  brinkcoin-stratum serve --tls-key key.pem --tls-cert cert.pem
        [--port 3333] [--bind 0.0.0.0] [--max-connections 256] [--per-ip 8] [--pool URL]
  brinkcoin-stratum serve            without TLS: this computer only (127.0.0.1), for trials
  brinkcoin-stratum check stratum.example.com:3333 [BRKaddress] [--ca own-authority.pem]

The pool at --pool checks every share, submits blocks and pays miners.
STRATUM-DEPLOY.md explains how to put this server online.`;

function fail(message: string): never { console.error(message); process.exit(1); }
const log = (text: string) => console.log(`${new Date().toISOString()} ${text}`);

function options(args: string[]) {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (!a.startsWith("--")) fail(`Unexpected "${a}".\n\n${HELP}`);
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) fail(`${a} needs a value.`);
    flags.set(a.slice(2), value);
  }
  return flags;
}
function whole(text: string, name: string, min: number, max: number) {
  const n = Number(text);
  if (!Number.isInteger(n) || n < min || n > max) fail(`--${name} must be a whole number from ${min} to ${max}.`);
  return n;
}

/** Wallets belong on another computer: a server reachable by strangers must hold nothing to steal. */
function refuseWallets() {
  for (const dir of new Set([process.cwd(), dirname(process.execPath)])) {
    if (existsSync(join(dir, "brinkcoin-data", "wallets.json")))
      fail(`A wallet is stored in ${join(dir, "brinkcoin-data")}. This server needs no wallet: run it from a folder without one, and keep wallets off this computer.`);
  }
}
function readTls(keyPath: string, certPath: string) {
  if (process.platform !== "win32" && (statSync(keyPath).mode & 0o077) !== 0)
    throw new Error(`${keyPath} can be read by other users of this computer. Run: chmod 600 ${keyPath}`);
  return { key: readFileSync(keyPath, "utf8"), cert: readFileSync(certPath, "utf8") };
}

async function check(args: string[]) {
  const at = args.indexOf("--ca");
  const caPath = at >= 0 ? args[at + 1] : undefined;
  if (at >= 0 && !caPath) fail("--ca needs a certificate file.");
  const [endpoint, address] = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
  if (!endpoint) fail(HELP);
  try {
    const result = await checkStratum(endpoint, address, caPath ? readFileSync(caPath, "utf8") : undefined);
    console.log(result.secure ? "Certificate accepted, connection encrypted." : "Connected WITHOUT encryption: fine on this computer, never for a public address.");
    console.log("The server answers Stratum.");
    if (result.job) console.log(`Work received from the pool: job ${result.job.id}, share difficulty ${result.job.shareBits} bits. Miners can connect.`);
    else console.log("Add a BRK address after the server to check that work arrives from the pool too.");
    process.exit(0);
  } catch (e) { fail(`Check failed: ${(e as Error).message}`); }
}

async function serve(args: string[]) {
  const flags = options(args);
  const known = ["tls-key", "tls-cert", "port", "bind", "max-connections", "per-ip", "pool"];
  for (const name of flags.keys()) if (!known.includes(name)) fail(`Unknown option --${name}.\n\n${HELP}`);
  const keyPath = flags.get("tls-key"), certPath = flags.get("tls-cert");
  if (!!keyPath !== !!certPath) fail("TLS needs both --tls-key and --tls-cert.");
  const host = flags.get("bind") ?? (keyPath ? "0.0.0.0" : "127.0.0.1");
  if (!keyPath && !["127.0.0.1", "::1", "localhost"].includes(host))
    fail("Without a certificate this server only listens on this computer. Add --tls-key and --tls-cert to open it to others.");
  const pool = (flags.get("pool") ?? POOL_URL).replace(/\/+$/, "");
  if (!/^https:\/\//.test(pool) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(pool)) fail("--pool must be an https address.");
  refuseWallets();
  let tls: { key: string; cert: string } | undefined;
  try { if (keyPath && certPath) tls = readTls(keyPath, certPath); } catch (e) { fail((e as Error).message); }
  const server = await startStratumServer({
    port: whole(flags.get("port") ?? "3333", "port", 1, 65535), host,
    maxConnections: whole(flags.get("max-connections") ?? "256", "max-connections", 1, 4096),
    maxPerIp: whole(flags.get("per-ip") ?? "8", "per-ip", 1, 4096),
    pool: async (path, body) => {
      const response = await fetch(pool + path, {
        signal: AbortSignal.timeout(15_000),
        ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      const answer: unknown = await response.json();
      if (!response.ok) throw new Error("Refused by the pool");
      return answer;
    },
    ...(tls ? { tls } : {}),
  }).catch((e: Error) => fail(`Cannot listen on ${host}: ${e.message}`));
  log(`BrinkHash Stratum listening on ${host}:${server.port}, ${tls ? "TLS on" : "no TLS (this computer only)"}. Pool: ${pool}`);
  log("No wallet and no wallet key are stored or used by this server.");

  let stamp = certPath ? statSync(certPath).mtimeMs : 0, last = "";
  setInterval(() => {
    if (keyPath && certPath) {
      try {
        const now = statSync(certPath).mtimeMs;
        if (now !== stamp) { server.reloadTls(readTls(keyPath, certPath)); stamp = now; log("Renewed certificate loaded."); }
      } catch (e) { log(`Certificate not reloaded: ${(e as Error).message}`); }
    }
    const s = server.stats();
    const line = `connections ${s.connections} from ${s.addresses} addresses · shares accepted ${s.accepted}, refused ${s.refused} · turned away ${s.turnedAway}`;
    if (line !== last) { last = line; log(line); }
  }, Number(process.env["BRINKCOIN_STRATUM_TICK_MS"]) || 60_000);
  const stop = () => { log("Stopping."); void server.close().then(() => process.exit(0)); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}

const [command, ...args] = process.argv.slice(2);
if (command === "serve") void serve(args);
else if (command === "check") void check(args);
else { console.log(HELP); process.exit(command === undefined || command === "help" || command === "--help" ? 0 : 1); }
