// Brinkcoin command-line programs: node, wallet, miner and pool.
// They apply the same rules as the web app (src/lib/chain.ts and src/lib/pool.ts).
// Bundle into one file with: bun build programs/brinkcoin.ts --target=node --outfile brinkcoin.mjs
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { availableParallelism, networkInterfaces } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import { emitKeypressEvents } from "node:readline";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

import {
  type Block,
  type BlockHeader,
  type Tx,
  type Wallet,
  AI_ADDRESS,
  COIN,
  FEE_FROM_HEIGHT,
  TARGET_BLOCK_MS,
  TX_FEE,
  buildCandidate,
  chainWork,
  checkBlock,
  checkNewTx,
  createGenesis,
  createWallet,
  getBalance,
  getNextSeq,
  getSpendable,
  hashBlock,
  headerPrefix,
  importWallet,
  meetsDifficulty,
  mineChunk,
  nextDifficulty,
  requiredFee,
  shareDifficulty,
  shouldSwitchBranch,
  signTx,
  txHistory,
  validateChain,
} from "../src/lib/chain";
import { type AiTurn, type AiVia, AI_MAX_ANSWER, signAiRequest, signAiWork, trimHistory } from "../src/lib/ai";
import { askAiMiners, streamAiAnswer } from "../src/lib/ai-client";
import { GPU_NONCE_MAX, GPU_NONCE_MIN } from "../src/lib/gpu-job";
import { gpuRestMs } from "../src/lib/gpu-job";
import { estimateMinerDay, stepPower } from "../src/lib/mining-display";
import { type GpuMiner, GPU_MAX_BATCH, createGpuMiner } from "../src/lib/gpu-miner";
import { type Payout, POOL_FEE_PCT, POOL_PAYOUT_MIN, POOL_SLICE_STEP, computePayouts, settleOwed, nonceBase as sliceBase, pickSlice, shareTerms } from "../src/lib/pool";
import { ONLINE_NODES } from "../src/lib/site";
import { WALLET_PAGE } from "./wallet-page";
import { startStratumBridge, startStratumServer } from "./stratum";
import { minerIdentity, minerStatisticsRows } from "./miner-display";

// The online node hosted by the Brinkcoin site (reachable once the site is published).
let DEFAULT_NODE: string = ONLINE_NODES[0];

/** Keeps the first address of the online node that answers. */
async function findOnlineNode() {
  for (const url of ONLINE_NODES) {
    const ok = await fetch(`${url}/info`, { signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
    if (ok) {
      DEFAULT_NODE = url;
      return;
    }
  }
  console.log("Warning: the online node is not answering. The Brinkcoin site is not published yet, or the internet is down.");
  console.log("The program stays open and keeps trying by itself.\n");
}
/** A node on this computer can be asked every second; the online one is asked less often. */
const pollMs = (url: string) => (/\/\/(127\.0\.0\.1|localhost)/.test(url) ? 1000 : 3000);
const MAX_FUTURE_MS = 2 * 60 * 1000;
const PAGE = 500;
const ADDRESS = new RegExp(`^${COIN.symbol}[0-9a-f]{32}$`);

// ---------- small helpers ----------

type Options = { args: string[]; flags: Record<string, string[]> };

function parseArgs(argv: string[]): Options {
  const args: string[] = [];
  const flags: Record<string, string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const item = argv[i] ?? "";
    if (item.startsWith("--")) {
      const next = argv[i + 1];
      const value = next !== undefined && !next.startsWith("--") ? (i++, next) : "true";
      (flags[item.slice(2)] ??= []).push(value);
    } else args.push(item);
  }
  return { args, flags };
}

const flag = (o: Options, name: string, fallback: string) => o.flags[name]?.at(-1) ?? fallback;
const trimUrl = (url: string) => url.replace(/\/+$/, "");
/** The miner's live screen, when one is on: events go to its list instead of scrolling the window. */
let screen: { event(line: string): void; refresh(): void } | null = null;
const log = (text: string) => {
  const line = `[${new Date().toLocaleTimeString("en-GB")}] ${text}`;
  if (screen) screen.event(line);
  else console.log(line);
};

const SPARK = "▁▂▃▄▅▆▇█";
/** Draws the latest speeds as a row of small bars. */
function sparkline(values: number[]): string {
  const top = Math.max(...values, 1);
  return values.map((v) => SPARK[Math.min(SPARK.length - 1, Math.floor((v / top) * SPARK.length))] ?? " ").join("");
}

/**
 * Turns the window into a screen redrawn in place once a second: speed, work and earnings stay
 * visible instead of scrolling away. Only in a real window; --plain or a redirected output keeps
 * the plain lines.
 */
function liveScreen(
  plain: boolean,
  title: string,
  rows: () => [string, string][],
  speed: () => number,
  hint = "Close this window to stop. Start with --plain for a plain scrolling log.",
) {
  if (plain || !process.stdout.isTTY) return;
  const events: string[] = [];
  const speeds: number[] = [];
  const started = Date.now();
  let best = 0;
  const draw = () => {
    const width = Math.max(40, Math.min(process.stdout.columns ?? 80, 100) - 1);
    const rule = "─".repeat(width);
    const up = Math.floor((Date.now() - started) / 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const lines = [
      `  ${title}`,
      rule,
      `  ${"Speed".padEnd(14)}${formatRate(speeds.at(-1) ?? 0)}   (best ${formatRate(best)})`,
      `  ${"".padEnd(14)}${sparkline(speeds)}`,
      ...rows().map(([name, value]) => `  ${name.padEnd(14)}${value}`),
      `  ${"Running for".padEnd(14)}${pad(Math.floor(up / 3600))}:${pad(Math.floor(up / 60) % 60)}:${pad(up % 60)}`,
      rule,
      "  Latest events",
      ...(events.length > 0 ? events : ["(nothing yet)"]).map((e) => `  ${e}`),
      rule,
      `  ${hint}`,
    ];
    // Each line is cut to the window and wiped to its end, then what is left below is cleared.
    process.stdout.write(`\x1b[H${lines.map((l) => `${l.slice(0, width)}\x1b[K`).join("\n")}\n\x1b[J`);
  };
  screen = {
    refresh: draw,
    event(line) {
      events.push(line);
      if (events.length > 8) events.shift();
      draw();
    },
  };
  process.stdout.write("\x1b[2J");
  setInterval(() => {
    const now = speed();
    best = Math.max(best, now);
    speeds.push(now);
    if (speeds.length > 40) speeds.shift();
    draw();
  }, 1000);
}

/** True while the menu is on screen: a mistake then goes back to the menu instead of closing the window. */
let inMenu = false;

function fail(text: string): never {
  if (inMenu) throw new Error(text);
  console.error(`Error: ${text}`);
  process.exit(1);
}

/** The other side gave no usable answer at all: it is off, unpublished or failing, not refusing. */
class Unreachable extends Error {}

/** timeoutMs 0 waits as long as the answer takes. */
async function request(url: string, body?: unknown, timeoutMs = 15_000): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
  } catch {
    throw new Unreachable(`cannot reach ${url}`);
  }
  const data: any = await res.json().catch(() => null);
  if (!res.ok && (res.status >= 500 || typeof data?.error !== "string")) throw new Unreachable(`answer ${res.status} from ${url}`);
  if (!res.ok) throw new Error(data.error);
  return data;
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on("data", (part: Buffer) => {
      size += part.length;
      if (size > 2_000_000) {
        reject(new Error("request too large"));
        req.destroy();
      } else parts.push(part);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString("utf8") || "null"));
      } catch {
        reject(new Error("invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function reply(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
  });
  res.end(JSON.stringify(data));
}

class Html {
  constructor(readonly body: string) {}
}

type Handler = (url: URL, body: unknown) => Promise<unknown> | unknown;

function serve(port: number, routes: Record<string, Handler>, name: string) {
  const server = createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") return reply(res, 204, null);
      const url = new URL(req.url ?? "/", "http://localhost");
      const handler = routes[`${req.method} ${url.pathname}`];
      if (!handler) return reply(res, 404, { error: "unknown address" });
      const body = req.method === "POST" ? await readBody(req) : null;
      const result = await handler(url, body);
      if (result instanceof Html) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(result.body);
      } else reply(res, 200, result);
    } catch (error) {
      reply(res, 400, { error: error instanceof Error ? error.message : "error" });
    }
  });
  server.on("error", (error: NodeJS.ErrnoException) =>
    fail(error.code === "EADDRINUSE" ? `port ${port} is already in use.` : error.message),
  );
  server.listen(port, "0.0.0.0", () => log(`${name} listening on port ${port}`));
}

// ---------- shapes received from the network ----------

const isStr = (v: unknown): v is string => typeof v === "string" && v.length <= 200;
const isInt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function isTx(v: any): v is Tx {
  return (
    v && isStr(v.id) && (v.from === null || isStr(v.from)) && isStr(v.to) && isInt(v.amount) &&
    isInt(v.fee) && isInt(v.seq) && isStr(v.publicKey) && isStr(v.signature)
  );
}

function isBlock(v: any): v is Block {
  return (
    v && isInt(v.index) && isInt(v.timestamp) && isStr(v.prevHash) && isInt(v.difficulty) &&
    isStr(v.miner) && isInt(v.nonce) && isStr(v.hash) && Array.isArray(v.txs) &&
    v.txs.length <= 50 && v.txs.every(isTx)
  );
}

/** A block cannot be dated before the one it follows, nor far in the future. */
function checkTime(previous: Block | undefined, block: Block): string | null {
  if (previous && block.timestamp <= previous.timestamp) return "Dated before the previous block.";
  if (block.timestamp > Date.now() + MAX_FUTURE_MS) return "Dated in the future.";
  return null;
}

// ---------- wallets on disk ----------

function walletStore(dir: string) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "wallets.json");
  const load = (): Record<string, Wallet> =>
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const save = (wallets: Record<string, Wallet>) =>
    writeFileSync(file, JSON.stringify(wallets, null, 2), { mode: 0o600 });
  return { file, load, save };
}

/** Accepts a wallet name from this computer or a full address. */
function resolveAddress(dir: string, nameOrAddress: string | undefined): string {
  if (!nameOrAddress) fail("give a wallet name or an address.");
  const wallet = walletStore(dir).load()[nameOrAddress];
  if (wallet) return wallet.address;
  if (ADDRESS.test(nameOrAddress)) return nameOrAddress;
  return fail(`"${nameOrAddress}" is neither a wallet on this computer nor an address.`);
}

// ---------- node ----------

function runNode(o: Options) {
  const dir = flag(o, "data", "brinkcoin-data");
  const port = Number(flag(o, "port", "8333"));
  const peers = (o.flags["peer"] ?? []).flatMap((p) => p.split(",")).map(trimUrl).filter(Boolean);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "chain.json");

  let chain: Block[] = [createGenesis()];
  let pending: Tx[] = [];
  if (existsSync(file)) {
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(saved) || !saved.every(isBlock) || validateChain(saved).some((r) => r !== null)) {
      fail(`the chain saved in ${file} is not valid.`);
    }
    chain = saved;
  }
  log(`Chain loaded: ${chain.length - 1} mined blocks.`);

  const tip = () => chain[chain.length - 1]!;
  const save = () => {
    writeFileSync(`${file}.tmp`, JSON.stringify(chain));
    renameSync(`${file}.tmp`, file);
  };
  const prune = () => {
    const kept: Tx[] = [];
    for (const tx of pending) if (checkNewTx(chain, kept, tx) === null) kept.push(tx);
    pending = kept;
  };
  const broadcast = (path: string, body: unknown) => {
    for (const peer of peers) request(peer + path, body).catch(() => {});
  };

  /** Returns null when the block was added, "known" when we already have it, or why it is refused. */
  const acceptBlock = (block: Block): string | null => {
    if (block.index <= tip().index) {
      return chain[block.index]?.hash === block.hash ? "known" : "Another block already holds this place.";
    }
    const reason = checkBlock(chain, block) ?? checkTime(tip(), block);
    if (reason) return reason;
    chain.push(block);
    prune();
    save();
    log(`Block #${block.index} accepted (${block.txs.length - 1} transfers, miner ${block.miner.slice(0, 12)}…)`);
    return null;
  };

  const fetchBlocks = async (peer: string, from: number, upTo: number) => {
    const blocks: Block[] = [];
    while (from + blocks.length <= upTo) {
      const page: unknown = await request(`${peer}/chain?from=${from + blocks.length}`);
      if (!Array.isArray(page) || page.length === 0 || !page.every(isBlock)) break;
      blocks.push(...page);
    }
    return blocks;
  };

  const syncFrom = async (peer: string) => {
    const info = await request(`${peer}/info`);
    if (!isInt(info?.height) || info.height <= tip().index) return;
    const missing = await fetchBlocks(peer, tip().index + 1, info.height);
    if (missing.length > 0 && missing.every((block) => acceptBlock(block) === null)) return;
    if (tip().index >= info.height) return;
    // The peer is on another branch: take its whole chain if it is valid and longer.
    const full = await fetchBlocks(peer, 0, info.height);
    const valid =
      full.length > chain.length &&
      validateChain(full).every((r) => r === null) &&
      full.every((block, i) => i === 0 || checkTime(full[i - 1], block) === null);
    if (!valid) return;
    chain = full;
    prune();
    save();
    log(`Chain replaced by the one from ${peer}: ${chain.length - 1} blocks.`);
  };

  let syncing = false;
  const syncAll = async () => {
    if (syncing) return;
    syncing = true;
    for (const peer of peers) await syncFrom(peer).catch(() => {});
    syncing = false;
  };
  if (peers.length > 0) {
    log(`Peers: ${peers.join(", ")}`);
    void syncAll();
    setInterval(() => void syncAll(), 5000);
  }

  const address = (url: URL) => {
    const value = url.searchParams.get("address") ?? "";
    if (!ADDRESS.test(value)) throw new Error("invalid address");
    return value;
  };

  serve(
    port,
    {
      "GET /info": () => ({
        coin: COIN,
        height: tip().index,
        lastHash: tip().hash,
        difficulty: nextDifficulty(chain),
        pending: pending.length,
        peers,
      }),
      "GET /chain": (url) => {
        const from = Math.max(0, Number(url.searchParams.get("from")) || 0);
        return chain.slice(from, from + PAGE);
      },
      "GET /pending": () => pending,
      "GET /balance": (url) => {
        const a = address(url);
        return {
          address: a,
          balance: getBalance(chain, a),
          spendable: getSpendable(chain, pending, a),
          nextSeq: getNextSeq(chain, pending, a),
        };
      },
      "GET /history": (url) => txHistory(chain, pending, address(url)).slice(0, 100),
      "GET /template": (url) => buildCandidate(chain, pending, address(url), Date.now()),
      "POST /tx": (_url, body) => {
        if (!isTx(body)) throw new Error("malformed transaction");
        if (pending.some((tx) => tx.id === body.id)) return { ok: true, known: true };
        const reason = checkNewTx(chain, pending, body);
        if (reason) throw new Error(reason);
        pending.push(body);
        log(`Transfer received: ${body.amount} ${COIN.symbol} to ${body.to.slice(0, 12)}…`);
        broadcast("/tx", body);
        return { ok: true };
      },
      "POST /block": (_url, body) => {
        if (!isBlock(body)) throw new Error("malformed block");
        const reason = acceptBlock(body);
        if (reason === "known") return { ok: true, known: true };
        if (reason) {
          // A block from further ahead means we are late: catch up with our peers.
          if (body.index > tip().index + 1) void syncAll();
          throw new Error(reason);
        }
        broadcast("/block", body);
        return { ok: true, height: tip().index };
      },
    },
    "Node",
  );
}

// ---------- wallet ----------

async function runWallet(o: Options) {
  const dir = flag(o, "data", "brinkcoin-data");
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  const store = walletStore(dir);
  const wallets = store.load();
  const [action, a, b, c, d] = o.args;
  const need = (name: string | undefined): Wallet =>
    (name && wallets[name]) || fail(`wallet "${name ?? ""}" not found in ${store.file}.`);

  if (action === "new" || action === "import") {
    if (!a) fail("give the wallet a name.");
    if (wallets[a]) fail(`a wallet named "${a}" already exists.`);
    const wallet = action === "new" ? createWallet(a) : importWallet(a, b ?? "");
    if (!wallet) fail("this secret key is not valid.");
    wallets[a] = wallet;
    store.save(wallets);
    console.log(`Wallet "${a}" saved in ${store.file}`);
    console.log(`Address: ${wallet.address}`);
  } else if (action === "list") {
    const names = Object.keys(wallets);
    if (names.length === 0) console.log("No wallet yet. Create one with: wallet new <name>");
    for (const name of names) {
      const wallet = need(name);
      const info = await request(`${node}/balance?address=${wallet.address}`).catch(() => null);
      console.log(`${name.padEnd(16)} ${wallet.address}  ${info ? `${info.balance} ${COIN.symbol}` : "(node unreachable)"}`);
    }
  } else if (action === "show") {
    const wallet = need(a);
    console.log(`Address    : ${wallet.address}`);
    console.log(`Secret key : ${wallet.secretKey}   (never show it to anyone)`);
  } else if (action === "balance") {
    const info = await request(`${node}/balance?address=${resolveAddress(dir, a)}`);
    console.log(`Balance: ${info.balance} ${COIN.symbol} (${info.spendable} available)`);
  } else if (action === "send") {
    const wallet = need(a);
    const to = resolveAddress(dir, b);
    const amount = Number(c);
    const fee = Number(d ?? requiredFee(wallet.address, to));
    const info = await request(`${node}/balance?address=${wallet.address}`);
    const tx = signTx(wallet, to, amount, fee, info.nextSeq);
    await request(`${node}/tx`, tx);
    console.log(`${amount} ${COIN.symbol} (+${fee} fee) signed and sent. It will be confirmed in the next block.`);
  } else if (action === "history") {
    const address = resolveAddress(dir, a);
    const entries: any[] = await request(`${node}/history?address=${address}`);
    if (entries.length === 0) console.log("No activity.");
    for (const e of entries) {
      const other = e.direction === "in" ? (e.tx.from ?? "mining reward") : e.tx.to;
      const where = e.blockIndex === null ? "waiting" : `block #${e.blockIndex}`;
      console.log(`${e.direction === "in" ? "+" : "-"}${String(e.tx.amount).padEnd(8)} ${where.padEnd(14)} ${other}`);
    }
  } else {
    fail("unknown wallet command. Start the program without arguments to see the help.");
  }
}

// ---------- Brink AI: an assistant paid in BRK ----------

type AiInfo = { price: number; minerPrice: number; minerPay: number; payTo: string; credit: number; maxQuestion: number; cards: number; models: string[] };

const aiInfo = (node: string, address: string): Promise<AiInfo> => request(`${node}/ai/info?address=${address}`);

/** Moves BRK from the wallet to its AI credit: an ordinary transfer to the AI address. */
async function aiTopUp(node: string, wallet: Wallet, amount: number) {
  if (!Number.isInteger(amount) || amount <= 0) fail("the amount must be a whole number above zero.");
  const [info, balance] = await Promise.all([aiInfo(node, wallet.address), request(`${node}/balance?address=${wallet.address}`)]);
  await request(`${node}/tx`, signTx(wallet, info.payTo, amount, requiredFee(wallet.address, info.payTo), balance.nextSeq));
  console.log(`${amount} ${COIN.symbol} sent to your AI credit, with no fee. It counts once the next block confirms it, about a minute.`);
}

/** Asks one question and writes the answer as it comes. Returns the answer. */
async function aiAnswer(node: string, wallet: Wallet, question: string, via: AiVia = "site", history: readonly AiTurn[] = []) {
  const signed = signAiRequest(wallet, question, Date.now(), via, history);
  let reply;
  if (via === "miners") {
    console.log("Waiting for a miner's graphics card to answer (up to 3 minutes)...");
    reply = await askAiMiners(node, signed);
    console.log(`\nBrink AI (${reply.model ?? "a miner's card"}): ${reply.answer}\n`);
  } else {
    process.stdout.write("\nBrink AI: ");
    reply = await streamAiAnswer(node, signed, (piece) => process.stdout.write(piece));
    process.stdout.write("\n\n");
  }
  console.log(`(${reply.cost} ${COIN.symbol} spent · ${reply.credit} ${COIN.symbol} of AI credit left)`);
  return reply.answer;
}

/** After a top-up, waits for the block that turns it into credit. */
async function aiWaitForCredit(node: string, address: string, needed: number) {
  console.log("Waiting for the next block to confirm it (a miner must be mining)...");
  for (let waited = 0; waited < 180_000; waited += 5000) {
    await sleep(5000);
    const info = await aiInfo(node, address).catch(() => null);
    if (info && info.credit >= needed) return true;
  }
  console.log("Not confirmed yet. Your credit will count as soon as a block is found: come back in a moment.");
  return false;
}

/** The AI screen of the menus: a conversation that remembers what was said, paid answer by answer. */
async function aiChat(node: string, wallet: Wallet) {
  let history: AiTurn[] = [];
  let via: AiVia = "site";
  console.log(`\nBrink AI · type your question, or one of these words:`);
  console.log(`  credit = add AI credit   miners = ask the miners' cards   site = ask the site's model`);
  console.log(`  new = start a new conversation   save = write this conversation to a file   Enter = go back`);
  for (;;) {
    const info = await aiInfo(node, wallet.address);
    const price = via === "miners" ? info.minerPrice : info.price;
    console.log(
      `\nAnswers by ${via === "miners" ? `the miners' cards (${info.cards} online)` : "the site's model"} · ${price} ${COIN.symbol} each · your AI credit: ${info.credit} ${COIN.symbol}`,
    );
    let typed = info.credit < price ? "credit" : await ask("You: ");
    if (!typed) return;
    const word = typed.toLowerCase();
    if (word === "credit") {
      typed = await ask(`How many ${COIN.symbol} do you move to your AI credit? (Enter to go back): `);
      if (!typed) return;
      await aiTopUp(node, wallet, Number(typed));
      if (!(await aiWaitForCredit(node, wallet.address, price))) return;
    } else if (word === "miners") {
      if (info.cards === 0) console.log("No miner's card is online right now.");
      else {
        via = "miners";
        console.log("The miner who answers reads your question: keep private things for the site's model.");
      }
    } else if (word === "site") via = "site";
    else if (word === "new") {
      history = [];
      console.log("New conversation.");
    } else if (word === "save") {
      if (history.length === 0) console.log("Nothing to save yet.");
      else {
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const file = join("brinkcoin-data", `brink-ai-${stamp}.txt`);
        mkdirSync("brinkcoin-data", { recursive: true });
        writeFileSync(file, history.map((turn) => `${turn.role === "user" ? "You" : "Brink AI"}: ${turn.text}`).join("\n\n") + "\n");
        console.log(`Conversation written to ${file}`);
      }
    } else {
      try {
        const answer = await aiAnswer(node, wallet, typed, via, history);
        history = [...history, { role: "user", text: typed }, { role: "assistant", text: answer }];
      } catch (error) {
        console.log(`\n${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

async function runAi(o: Options) {
  const dir = flag(o, "data", "brinkcoin-data");
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  const [name, action, ...rest] = o.args;
  const wallet = (name && walletStore(dir).load()[name]) || fail(`wallet "${name ?? ""}" not found.`);
  if (action === "topup") await aiTopUp(node, wallet, Number(rest[0]));
  else if (action === "ask") await aiAnswer(node, wallet, rest.join(" "), flag(o, "miners", "") ? "miners" : "site");
  else {
    const info = await aiInfo(node, wallet.address);
    console.log(`One answer costs ${info.price} ${COIN.symbol} (${info.minerPrice} from a miner's card, ${info.cards} online). Your AI credit: ${info.credit} ${COIN.symbol}.`);
    console.log(`Add credit with: ai ${name} topup <amount>   Ask with: ai ${name} ask "your question" [--miners]`);
  }
}

// ---------- lending the graphics card to Brink AI ----------

const OLLAMA_HELP = `No AI model was found on this computer.
To lend your graphics card you need Ollama, a free program that runs AI models on it:
  1. Install it from https://ollama.com
  2. Download a model, for example by typing in a terminal:  ollama pull llama3.2
  3. Come back here and choose this again.`;

/** The models the local Ollama program can run, or null when it is not there. */
async function ollamaModels(ollama: string): Promise<string[] | null> {
  try {
    const res = await fetch(`${ollama}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { models?: { name?: string }[] };
    return (data.models ?? []).map((m) => m.name ?? "").filter((name) => name.length > 0);
  } catch {
    return null;
  }
}

async function ollamaAnswer(ollama: string, model: string, question: string, history: readonly AiTurn[]): Promise<string> {
  const res = await fetch(`${ollama}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: "system", content: `You are Brink AI, the assistant of ${COIN.name} (${COIN.symbol}). Reply in the language of the question, in plain text without Markdown tables or headings. Be direct and complete.` },
        ...history.map((turn) => ({ role: turn.role, content: turn.text })),
        { role: "user", content: question },
      ],
    }),
  });
  if (!res.ok) throw new Error(`the model answered ${res.status}`);
  const data = (await res.json()) as { message?: { content?: string } };
  return (data.message?.content ?? "").trim().slice(0, AI_MAX_ANSWER);
}

/** Answers Brink AI questions with a model running on this computer's graphics card, for BRK. */
async function runLend(o: Options) {
  const dir = flag(o, "data", "brinkcoin-data");
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  const ollama = trimUrl(flag(o, "ollama", "http://127.0.0.1:11434"));
  const name = o.args[0] ?? flag(o, "wallet", "");
  const wallet = (name && walletStore(dir).load()[name]) || fail(`wallet "${name}" not found.`);
  const models = await ollamaModels(ollama);
  if (!models || models.length === 0) fail(OLLAMA_HELP);
  const wanted = flag(o, "model", "");
  const model = wanted || models[0] || "";
  if (!models.includes(model)) fail(`the model "${model}" is not installed. Installed: ${models.join(", ")}`);
  log(`Lending this computer's graphics card to Brink AI with the model ${model}.`);
  log(`Earnings go to ${wallet.address}`);
  let said = "";
  let answered = 0;
  for (;;) {
    try {
      const work = await request(`${node}/ai/work`, signAiWork(wallet, Date.now(), "claim", model));
      const status = `Waiting for questions · ${work.owed} ${COIN.symbol} owed, ${work.paid} ${COIN.symbol} already paid (paid out every ${work.payoutMin} ${COIN.symbol})`;
      if (!work.job) {
        if (status !== said) log(status);
        said = status;
        await sleep(4000);
        continue;
      }
      log("A question arrived: the card is answering...");
      const started = Date.now();
      const answer = await ollamaAnswer(ollama, model, work.job.question, work.job.history ?? []);
      if (!answer) throw new Error("the model gave an empty answer");
      const done = await request(`${node}/ai/work`, signAiWork(wallet, Date.now(), "result", model, work.job.id, answer));
      answered++;
      log(`Answer ${answered} given in ${((Date.now() - started) / 1000).toFixed(1)} s: +${done.earned} ${COIN.symbol} (${done.owed} ${COIN.symbol} owed, ${done.paid} paid)`);
      said = "";
    } catch (error) {
      log(`Waiting: ${error instanceof Error ? error.message : String(error)}`);
      said = "";
      await sleep(8000);
    }
  }
}

// ---------- miner ----------

type Hit = { nonce: number; hash: string };

/** The largest nonce written with 10 digits. */
const GPU_NONCE_MAX_DIGITS = 9_999_999_999;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 1 234 567 890 becomes "1.23 GH/s". */
function formatRate(hashesPerSecond: number): string {
  const units = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s"];
  let value = Math.max(0, hashesPerSecond);
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(2)} ${units[unit] ?? "H/s"}`;
}

/** Follows the miner's balance on the node, to show what the session has earned so far. */
function earningsTracker(node: string, address: string) {
  let first: number | null = null;
  let latest: number | null = null;
  const refresh = () =>
    request(`${node}/balance?address=${address}`).then(
      (info) => {
        if (!isInt(info?.balance)) return;
        latest = info.balance;
        first ??= info.balance;
      },
      () => {},
    );
  void refresh();
  setInterval(() => void refresh(), 30_000);
  return () =>
    latest === null || first === null ? "" : ` · balance ${latest} ${COIN.symbol} (+${Math.max(0, latest - first)} this session)`;
}

type QueuedShare = { jobId: string; nonce: number; weight: number; tries: number };

/** Sends shares a few at a time and tries again when the pool cannot be reached. */
function shareSender(pool: string, address: string) {
  const queue: QueuedShare[] = [];
  const stats = { accepted: 0, rejected: 0, blocks: 0, weight: 0, failed: 0 };
  /** When each reason was last written, so the same refusal does not fill the screen. */
  const told = new Map<string, number>();
  let sending = 0;
  const pump = () => {
    while (sending < 3 && queue.length > 0) {
      const share = queue.shift();
      if (!share) break;
      sending++;
      request(`${pool}/share`, { jobId: share.jobId, address, nonce: share.nonce })
        .then((r) => {
          stats.accepted++;
          stats.weight += isInt(r?.weight) && r.weight > 0 ? r.weight : share.weight;
          if (r?.block) {
            stats.blocks++;
            log("That share was a block: the pool is splitting the reward.");
          }
        })
        .catch((error: Error) => {
          if (error instanceof Unreachable && share.tries < 3) queue.push({ ...share, tries: share.tries + 1 });
          else if (error instanceof Unreachable) {
            stats.failed++;
            log("No pool reply after retries: share delivery unconfirmed, not counted as refused.");
          }
          else {
            stats.rejected++;
            const reason = error.message.replace(/\.$/, "");
            if (Date.now() - (told.get(reason) ?? 0) > 60_000) {
              told.set(reason, Date.now());
              log(`Share refused by the pool: ${reason}${/stale/i.test(reason) ? " (a new block arrived first)" : ""}.`);
            }
          }
        })
        .finally(() => {
          sending--;
          pump();
        });
    }
  };
  return {
    stats,
    send(jobId: string, nonce: number, weight: number) {
      if (queue.length >= 200) queue.shift();
      queue.push({ jobId, nonce, weight, tries: 0 });
      pump();
    },
    /** Shares of an older job are worth nothing: no need to send them. */
    drop(keepJobId: string) {
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i]?.jobId !== keepJobId) queue.splice(i, 1);
    },
  };
}

const coins = (n: number) => (n >= 100 ? String(Math.round(n)) : n.toFixed(n >= 1 ? 1 : 3));

/** Reads the network's speed, and in a pool what the pool owes this miner, to show what mining brings. */
function outlookTracker(node: string, pool: string | null, address: string) {
  let network = 0;
  let reward = 0;
  let feePct: number | null = null;
  let minPayout = POOL_PAYOUT_MIN;
  let owed: number | null = null;
  let roundPct: number | null = null;
  /** True for a pool that does not say what it owes. */
  let silent = false;
  const refresh = async () => {
    await request(`${node}/stats`).then(
      (s) => {
        if (Number.isFinite(s?.networkHashrate)) network = s.networkHashrate;
        if (isInt(s?.blockReward)) reward = s.blockReward;
      },
      () => {},
    );
    if (!pool) return;
    await request(`${pool}/stats`).then(
      (s) => {
        if (Number.isFinite(s?.feePct)) feePct = s.feePct;
        if (isInt(s?.minPayout) && s.minPayout > 0) minPayout = s.minPayout;
        // Only the Brinkcoin pool publishes what it owes each miner.
        if (!Array.isArray(s?.active)) {
          silent = true;
          return;
        }
        const mine = s.active.find((m: any) => m?.address === address);
        owed = Number.isFinite(mine?.owed) ? mine.owed : 0;
        const round = Array.isArray(s?.shares) ? s.shares.find((m: any) => m?.address === address) : null;
        roundPct = Number.isFinite(round?.shares) && s.totalShares > 0 ? (round.shares / s.totalShares) * 100 : 0;
      },
      () => {},
    );
  };
  void refresh();
  setInterval(() => void refresh(), 45_000);
  return {
    perDay(hashrate: number): number | null {
      return estimateMinerDay({ hashrate, networkHashrate: network, blockReward: reward, poolFeePct: pool ? (feePct ?? POOL_FEE_PCT) : 0 });
    },
    estimate(hashrate: number): string {
      const day = this.perDay(hashrate);
      if (day === null) return "waiting for the network's speed...";
      return `about ${coins(day)} ${COIN.symbol} a day at this speed${pool ? ", after the pool fee" : ""} (an average, not a promise)`;
    },
    poolBalance(): string {
      if (silent) return "this pool does not publish it";
      if (owed === null) return "reading the pool's books...";
      return `${coins(owed)} of ${minPayout} ${COIN.symbol} before the next payout · ${(roundPct ?? 0).toFixed(1)}% of this round's work`;
    },
  };
}

type MinerKey = "pause" | "up" | "down" | "quit" | "statistics";

/** Listens to single keys while the live screen is on. False when the keyboard cannot be read that way. */
function minerKeys(onKey: (key: MinerKey) => void): boolean {
  if (!process.stdin.isTTY) return false;
  try {
    emitKeypressEvents(process.stdin);
    // The menu's reader already reads key by key; without it, ask for it here.
    if (!lineReader) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("keypress", (text: string | undefined, key: { name?: string; ctrl?: boolean; sequence?: string } | undefined) => {
      if (key?.ctrl && key.name === "c") return onKey("quit");
      const typed = (text ?? key?.sequence ?? "").toLowerCase();
      if (typed === "p" || typed === " ") onKey("pause");
      else if (typed === "+" || typed === "=") onKey("up");
      else if (typed === "-" || typed === "_") onKey("down");
      else if (typed === "q") onKey("quit");
      else if (typed === "s") onKey("statistics");
    });
    return true;
  } catch {
    return false;
  }
}

/** Gives up on a card that stays silent, so the miner can open it again. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer after ${Math.round(ms / 1000)} seconds`)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
const CARD_ANSWER_MS = 60_000;

/** Mines with the graphics card; every result is checked again on the processor before it is sent. */
async function mineWithCard(
  card: GpuMiner,
  reopen: () => Promise<GpuMiner | null>,
  node: string,
  pool: string | null,
  address: string,
  plain: boolean,
  power = 100,
  worker = "rig-1",
) {
  log(`Graphics card in use: ${card.name}${power < 100 ? `, held to ${power}% of its time` : ""}`);
  const earnings = earningsTracker(node, address);
  const outlook = outlookTracker(node, pool, address);
  const sender = pool ? shareSender(pool, address) : null;
  const startedAt = Date.now();
  let totalHashes = 0;
  let paused = false;
  let cardFailures = 0;
  let header: BlockHeader | null = null;
  let prefix = "";
  let jobId = "";
  let bits = 0;
  let target = 0;
  let nonce = 0;
  let lastCheck = 0;
  let jobAt = 0;
  // A pool gives each miner its own slice of nonces: the slice comes before the digits tried here.
  let sliceOffset = 0;
  let shareWeight = 1;
  // A pool that lets the miner pick its slices: no request is needed when a slice is used up,
  // and a fast card asks for harder shares that count for more, instead of flooding the pool.
  let basePrefix: string | null = null;
  let maxExtra = 0;
  let baseShareBits = 0;
  let pendingSeen = -1;
  let exhausted = false;
  let batch = 1 << 18;
  let hashes = 0;
  let blocks = 0;
  let rate = 0;
  let reportAt = Date.now();
  let showStatistics = true;
  let refusedBlocks = 0;
  const statistics = () => minerStatisticsRows({ device: card.name, worker, rate, hashes: totalHashes,
    elapsedMs: Date.now() - startedAt, accepted: sender?.stats.accepted ?? 0,
    rejected: sender?.stats.rejected ?? refusedBlocks, weight: sender?.stats.weight ?? 0,
    blocks: sender?.stats.blocks ?? blocks, pooled: !!pool, failed: sender?.stats.failed ?? 0 });

  liveScreen(
    plain,
    `BRINKCOIN MINER · graphics card · ${pool ? "pool" : "solo"}`,
    () => [
      ...(showStatistics ? statistics() : [["Statistics", "Hidden · press S to show"] as [string, string]]),
      [pool ? "Pool" : "Node", pool ?? node],
      ["Difficulty", bits ? `${bits} bits${pool && target ? ` · your shares at ${target} bits` : ""}` : "waiting for work"],
      sender
        ? ["Shares", `${sender.stats.accepted} accepted · ${sender.stats.rejected} refused · ${sender.stats.blocks} blocks for the pool`]
        : ["Blocks found", String(blocks)],
      ["Estimate", outlook.estimate(rate)],
      ...(pool ? [["Pool balance", outlook.poolBalance()] as [string, string]] : []),
      ["Wallet", earnings().replace(/^ · /, "") || "reading the balance..."],
      ["Paying to", address],
      ["Card power", `${power}%${paused ? " · PAUSED (press P to resume)" : ""}`],
    ],
    () => rate,
    "S statistics · P pause/resume · +/- power · Q quit · --plain scrolling log",
  );

  /** What this session did, written when the miner is stopped. */
  const quit = () => {
    const live = screen !== null;
    screen = null;
    try {
      if (process.stdin.isTTY && !lineReader) process.stdin.setRawMode(false);
    } catch {
      // the keyboard is already back to normal
    }
    const seconds = Math.max(1, (Date.now() - startedAt) / 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const lines = [
      "",
      "Mining stopped. This session:",
      ...statistics().map(([name, value]) => `  ${name.padEnd(14)} ${value}`),
      `  Time         ${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(Math.floor(seconds) % 60)}`,
      `  Average      ${formatRate(totalHashes / seconds)}`,
      sender
        ? `  Shares       ${sender.stats.accepted} accepted · ${sender.stats.rejected} refused · ${sender.stats.blocks} blocks for the pool`
        : `  Blocks found ${blocks}`,
      ...(pool ? [`  Pool balance ${outlook.poolBalance()}`] : []),
      `  Wallet       ${earnings().replace(/^ · /, "") || "balance not read"}`,
      "",
    ];
    process.stdout.write(`${live ? "\x1b[2J\x1b[H" : ""}${lines.join("\n")}\n`);
    process.exit(0);
  };
  process.on("SIGINT", quit);
  minerKeys((key) => {
      if (key === "quit") return quit();
      if (key === "statistics") {
        if (screen) { showStatistics = !showStatistics; screen.refresh(); }
        else console.log(statistics().map(([name, value]) => `${name.padEnd(14)} ${value}`).join("\n"));
        return;
      }
      if (key === "pause") {
        paused = !paused;
        log(paused ? "Paused: the card is resting. Press P to mine again." : "Mining again.");
      } else {
        const next = stepPower(power, key === "up" ? 1 : -1);
        if (next !== power) {
          power = next;
          log(`Card power set to ${power}%.`);
        }
      }
    });

  /** Aims at about one share every five seconds. */
  const wantedExtra = () => {
    if (rate <= 0) return 0;
    const extra = Math.ceil(Math.log2((rate * 5) / 2 ** baseShareBits));
    return Math.min(maxExtra, Math.max(0, extra));
  };
  const takeSlice = () => {
    if (basePrefix === null) return;
    const slice = pickSlice(wantedExtra(), Math.random());
    const terms = shareTerms(sliceBase(slice), bits);
    prefix = basePrefix + slice;
    sliceOffset = sliceBase(slice);
    target = terms.bits;
    shareWeight = terms.weight;
    nonce = GPU_NONCE_MIN;
  };

  /** Asks the pool or the node whether the work changed, and takes the new work when it did. */
  const refresh = async (now: number) => {
    if (pool) {
      const query = exhausted ? "fresh=1" : `have=${encodeURIComponent(jobId)}`;
      const job = await request(`${pool}/job?address=${address}&${query}`);
      if (!job.same) {
        jobId = job.id;
        bits = job.blockBits;
        sender?.drop(jobId);
        if (isStr(job.basePrefix) && job.sliceStep === POOL_SLICE_STEP && isInt(job.baseShareBits)) {
          basePrefix = job.basePrefix;
          baseShareBits = job.baseShareBits;
          maxExtra = isInt(job.maxExtraBits) ? Math.min(job.maxExtraBits, bits - baseShareBits) : 0;
          takeSlice();
        } else {
          basePrefix = null;
          prefix = job.prefix;
          target = job.shareBits;
          shareWeight = 1;
          sliceOffset = isInt(job.nonceBase) ? job.nonceBase : 0;
          nonce = GPU_NONCE_MIN;
        }
      }
    } else {
      const info = await request(`${node}/info`);
      if (!prefix || exhausted || info.lastHash !== jobId || now - jobAt > 30_000 || info.pending !== pendingSeen) {
        const next: BlockHeader = await request(`${node}/template?address=${address}`);
        header = next;
        jobId = next.prevHash;
        prefix = headerPrefix(next);
        bits = target = next.difficulty;
        nonce = GPU_NONCE_MIN;
        jobAt = now;
        pendingSeen = info.pending;
      }
    }
    exhausted = false;
  };
  /** A check running in the background: the card keeps hashing meanwhile instead of waiting for the answer. */
  let checking: Promise<void> | null = null;

  for (;;) {
    try {
      if (paused) {
        rate = 0;
        await sleep(250);
        continue;
      }
      const now = Date.now();
      if (exhausted && prefix) {
        // The numbers of this job are used up: carry on without asking anyone.
        if (pool && basePrefix !== null) {
          takeSlice();
          exhausted = false;
        } else if (!pool && header) {
          header = { ...header, timestamp: Math.max(Date.now(), header.timestamp + 1) };
          prefix = headerPrefix(header);
          nonce = GPU_NONCE_MIN;
          exhausted = false;
        }
      }
      if (!prefix || exhausted) {
        // No work to do: wait for it.
        if (checking) await checking;
        if (!prefix || exhausted) {
          lastCheck = now;
          await refresh(now);
        }
      } else if (now - lastCheck > pollMs(pool ?? node) && !checking) {
        lastCheck = now;
        checking = refresh(now)
          .catch((error: unknown) => log(`Waiting: ${error instanceof Error ? error.message : "error"}`))
          .finally(() => (checking = null));
      }

      // Large enough to keep the card busy, small enough that every result fits in its answer.
      const want = Math.min(batch, GPU_MAX_BATCH, Math.max(4096, 2 ** Math.min(target + 5, 31)));
      if (nonce + want + 256 > GPU_NONCE_MAX) {
        exhausted = true;
        continue;
      }
      const began = Date.now();
      const worked = prefix;
      let result: Awaited<ReturnType<GpuMiner["search"]>>;
      try {
        result = await withTimeout(card.search(prefix, nonce, want, target), CARD_ANSWER_MS);
        cardFailures = 0;
      } catch (error) {
        // The card stopped answering (driver restart, sleep, a game taking it): open it again.
        cardFailures++;
        rate = 0;
        log(`The graphics card did not answer: ${error instanceof Error ? error.message : "error"}.`);
        if (cardFailures < 2) {
          await sleep(1000);
          continue;
        }
        log("Restarting the graphics card...");
        card.close();
        const next = await reopen().catch(() => null);
        if (next) {
          card = next;
          cardFailures = 0;
          batch = 1 << 18;
          log(`Graphics card back at work: ${card.name}`);
        } else {
          log("The card is not available yet: trying again in 10 seconds.");
          await sleep(10_000);
        }
        continue;
      }
      const took = Date.now() - began;
      if (took < 80 && batch < GPU_MAX_BATCH) batch *= 2;
      else if (took > 300 && batch > 4096) batch /= 2;
      // Below full power the card rests after each batch; the speed shown includes the rest.
      const rest = gpuRestMs(took, power);
      if (rest > 0) await sleep(rest);
      hashes += result.searched;
      totalHashes += result.searched;
      if (took > 0) {
        const current = (result.searched / (took + rest)) * 1000;
        rate = rate === 0 ? current : rate * 0.8 + current * 0.2;
      }
      // The work changed while the card was busy: these results belong to the old work.
      if (prefix !== worked) continue;
      nonce += result.searched;

      for (const candidate of result.hits) {
        const hit = mineChunk(prefix, candidate, 1, target);
        if (!hit) continue;
        if (sender) sender.send(jobId, sliceOffset + hit.nonce, shareWeight);
        else if (header) {
          const mined = header;
          try {
            await request(`${node}/block`, { ...mined, ...hit });
            blocks++;
            log(`Block #${mined.index} found and accepted. Reward: ${mined.txs[0]?.amount ?? 0} ${COIN.symbol}`);
          } catch (error) {
            refusedBlocks++;
            log(`Block #${mined.index} refused: ${error instanceof Error ? error.message : ""}`);
          }
          prefix = "";
          break;
        }
      }

      if (Date.now() - reportAt > 10_000) {
        const speed = formatRate((hashes / (Date.now() - reportAt)) * 1000);
        const work = sender
          ? `shares ${sender.stats.accepted} accepted, ${sender.stats.rejected} refused · ${sender.stats.blocks} blocks for the pool`
          : `${blocks} blocks found`;
        if (!screen) {
          const day = outlook.perDay(rate);
          log(`${speed} · difficulty ${bits} bits · ${work}${day === null ? "" : ` · about ${coins(day)} ${COIN.symbol} a day`}${earnings()}`);
        }
        hashes = 0;
        reportAt = Date.now();
      }
      await new Promise((resolve) => setImmediate(resolve));
    } catch (error) {
      log(`Waiting: ${error instanceof Error ? error.message : "error"}`);
      prefix = "";
      await sleep(2000);
    }
  }
}

/** Opens the card chosen with --card; called again when the card has to be restarted. */
function cardOpener(o: Options): () => Promise<GpuMiner | null> {
  const choice = flag(o, "card", "fast");
  if (choice !== "fast" && choice !== "eco") throw new Error("--card is fast (the most powerful card) or eco (the integrated or most economical one).");
  // For the tests only: the card fails this many searches after its first ones, as a lost card would.
  let faults = Number(process.env["BRINKCOIN_TEST_CARD_FAULTS"]) || 0;
  let calls = 0;
  return async () => {
    const card = await createGpuMiner(choice === "eco" ? "low-power" : "high-performance");
    if (!card || faults <= 0) return card;
    return {
      ...card,
      search: (...args) => (++calls > 5 && faults-- > 0 ? Promise.reject(new Error("device lost")) : card.search(...args)),
    };
  };
}

/** Measures how fast this computer mines, without mining: nothing is sent anywhere. */
async function runBenchmark(o: Options) {
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  const seconds = Math.min(120, Math.max(5, Number(flag(o, "seconds", "15")) || 15));
  const power = Number(flag(o, "power", "100"));
  if (!Number.isFinite(power) || power < 10 || power > 100) throw new Error("--power is a percentage from 10 to 100.");
  const card = o.flags["cpu"] ? null : await cardOpener(o)();
  // A text of the size of real work; no result can come out of it.
  const prefix = `1|${Date.now()}|${"0".repeat(64)}|${"0".repeat(64)}|30|${COIN.symbol}${"0".repeat(32)}|`;
  const stats = request(`${node}/stats`, undefined, 8000).catch(() => null);
  console.log(`\nSpeed test, ${seconds} seconds. Nothing is mined and nothing is sent.`);
  let hashrate = 0;
  if (card) {
    console.log(`Graphics card: ${card.name}${power < 100 ? `, held to ${power}% of its time` : ""}`);
    let batch = 1 << 18;
    let nonce = GPU_NONCE_MIN;
    let counted = 0;
    let measured = 0;
    const began = Date.now();
    let shown = began;
    while (Date.now() - began < seconds * 1000) {
      if (nonce + batch + 256 > GPU_NONCE_MAX) nonce = GPU_NONCE_MIN;
      const start = Date.now();
      const result = await withTimeout(card.search(prefix, nonce, batch, 256), CARD_ANSWER_MS);
      const took = Date.now() - start;
      if (took < 80 && batch < GPU_MAX_BATCH) batch = Math.min(GPU_MAX_BATCH, batch * 2);
      else if (took > 300 && batch > 4096) batch /= 2;
      const rest = gpuRestMs(took, power);
      if (rest > 0) await sleep(rest);
      nonce += result.searched;
      // The first two seconds only warm the card up and find the right batch size.
      if (Date.now() - began > 2000) {
        counted += result.searched;
        measured += took + rest;
      }
      if (Date.now() - shown > 3000 && measured > 0) {
        shown = Date.now();
        console.log(`  ${formatRate((counted / measured) * 1000)}`);
      }
    }
    hashrate = measured > 0 ? (counted / measured) * 1000 : 0;
    card.close();
  } else {
    const threads = Math.max(1, availableParallelism() - 1);
    console.log(o.flags["cpu"] ? "Processor test." : "No graphics card available: testing the processor.");
    const began = Date.now();
    let counted = 0;
    while (Date.now() - began < Math.min(seconds, 10) * 1000) {
      mineChunk(prefix, GPU_NONCE_MIN + counted, 2000, 256);
      counted += 2000;
      await new Promise((resolve) => setImmediate(resolve));
    }
    const one = (counted / (Date.now() - began)) * 1000;
    hashrate = one * threads;
    console.log(`  ${formatRate(one)} per thread, ${threads} thread(s) used when mining`);
  }
  console.log(`\nSpeed: ${formatRate(hashrate)}`);
  const net = await stats;
  if (!net || !Number.isFinite(net.networkHashrate) || !isInt(net.blockReward)) {
    console.log("The network could not be reached: no estimate of the earnings.");
    return;
  }
  const solo = estimateMinerDay({ hashrate, networkHashrate: net.networkHashrate + hashrate, blockReward: net.blockReward, poolFeePct: 0 });
  const pooled = estimateMinerDay({ hashrate, networkHashrate: net.networkHashrate + hashrate, blockReward: net.blockReward, poolFeePct: POOL_FEE_PCT });
  console.log(`Network today: ${formatRate(net.networkHashrate)} · block reward ${net.blockReward} ${COIN.symbol}`);
  if (solo !== null && pooled !== null) {
    console.log(`Joining with this speed would bring, on average:`);
    console.log(`  solo      about ${coins(solo)} ${COIN.symbol} a day (whole blocks, irregular)`);
    console.log(`  the pool  about ${coins(pooled)} ${COIN.symbol} a day (after the ${POOL_FEE_PCT}% fee, steadier)`);
    console.log("An estimate from today's network speed, not a promise: it falls when more miners join.");
  }
}

async function runMiner(o: Options) {
  const { worker } = minerIdentity(o.flags);
  log(`Algorithm: BrinkHash · worker: ${worker} (local label; pool accounts use your BRK address).`);
  const dir = flag(o, "data", "brinkcoin-data");
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  // A bare --pool means the online pool hosted by the Brinkcoin site.
  const poolFlag = o.flags["pool"]?.at(-1);
  let pool = poolFlag ? trimUrl(poolFlag === "true" ? `${node}/pool` : poolFlag) : null;
  const address = resolveAddress(dir, o.flags["wallet"]?.at(-1));
  const stratum = o.flags["stratum"]?.at(-1);
  if (stratum) {
    if (poolFlag) throw new Error("Choose --pool or --stratum, not both.");
    pool = (await startStratumBridge(stratum, address)).url;
    log(`Stratum: ${stratum} · BrinkHash`);
  }
  const plain = flag(o, "plain", "") === "true";
  keepChainCopy(dir, node);
  if (!o.flags["cpu"]) {
    const power = Number(flag(o, "power", "100"));
    if (!Number.isFinite(power) || power < 10 || power > 100) throw new Error("--power is a percentage from 10 to 100.");
    const open = cardOpener(o);
    const card = await open();
    if (card) {
      log(`Mining ${pool ? `in the pool ${pool}` : `solo on ${node}`} with the graphics card.`);
      log(`Earnings go to ${address}`);
      return mineWithCard(card, open, node, pool, address, plain, power, worker);
    }
    log("No graphics card available: mining with the processor.");
  }
  const threads = Math.max(1, Number(flag(o, "threads", String(Math.max(1, availableParallelism() - 1)))) || 1);

  let workers: Worker[] = [];
  let hashes = 0;
  /** Hashes counted since the live screen last looked, one second ago. */
  let second = 0;
  let found = 0;
  let rejected = 0;
  let failed = 0;
  let weight = 0;
  let poolBlocks = 0;
  let totalHashes = 0;
  let rate = 0;
  let showStatistics = true;
  const startedAt = Date.now();
  const statistics = () => minerStatisticsRows({ device: `CPU · ${threads} threads (no GPU)`, worker,
    rate, hashes: totalHashes, elapsedMs: Date.now() - startedAt, accepted: found, rejected,
    weight, blocks: pool ? poolBlocks : found, pooled: !!pool, failed });
  let onHit: (hit: Hit) => void = () => {};

  const stop = () => {
    for (const worker of workers) void worker.terminate();
    workers = [];
  };
  const start = (prefix: string, bits: number, base: number, handler: (hit: Hit) => void, step = 1e9) => {
    stop();
    onHit = handler;
    for (let i = 0; i < threads; i++) {
      const worker = new Worker(fileURLToPath(import.meta.url), {
        workerData: { prefix, bits, start: base + i * step },
      });
      worker.on("message", (m: { hashes?: number; hit?: Hit }) => {
        if (m.hashes) {
          hashes += m.hashes;
          second += m.hashes;
          totalHashes += m.hashes;
        }
        if (m.hit && workers.includes(worker)) onHit(m.hit);
      });
      worker.on("error", (error) => log(`A mining thread failed: ${error.message}`));
      workers.push(worker);
    }
  };

  log(`Mining ${pool ? `in the pool ${pool}` : `solo on ${node}`} with ${threads} processor thread(s).`);
  log(`Earnings go to ${address}`);

  let jobId = "";
  let jobAt = 0;
  let pendingSeen = -1;
  let busy = false;

  const refreshSolo = async () => {
    const info = await request(`${node}/info`);
    const stale = Date.now() - jobAt > 30_000 || info.pending !== pendingSeen;
    if (info.lastHash === jobId && !stale && workers.length > 0) return;
    const header: BlockHeader = await request(`${node}/template?address=${address}`);
    jobId = header.prevHash;
    jobAt = Date.now();
    pendingSeen = info.pending;
    start(headerPrefix(header), header.difficulty, 0, (hit) => {
      stop();
      request(`${node}/block`, { ...header, ...hit })
        .then(() => {
          found++;
          log(`Block #${header.index} found and accepted. Reward: ${header.txs[0]?.amount ?? 0} ${COIN.symbol}`);
        })
        .catch((error: Error) => { rejected++; log(`Block #${header.index} refused: ${error.message}`); });
    });
  };

  const refreshPool = async () => {
    const job = await request(`${pool}/job?address=${address}&have=${encodeURIComponent(jobId)}`);
    if (job.same && workers.length > 0) return;
    jobId = job.id;
    // A pool that hands out slices expects exactly 10 digits after the slice number.
    const sliced = isInt(job.nonceBase) && job.nonceBase > 0;
    const base: number = sliced ? job.nonceBase : 0;
    const step = sliced ? Math.floor((GPU_NONCE_MAX_DIGITS - GPU_NONCE_MIN) / threads) : 1e9;
    start(
      job.prefix,
      job.shareBits,
      sliced ? GPU_NONCE_MIN : job.nonceStart,
      (hit) => {
        const sentFor = jobId;
        request(`${pool}/share`, { jobId: sentFor, address, nonce: base + hit.nonce })
          .then((r) => {
            found++;
            weight += isInt(r?.weight) && r.weight > 0 ? r.weight : 1;
            if (r.block) { poolBlocks++; log("That share was a block: the pool is splitting the reward."); }
          })
          .catch((error: Error) => {
            if (error instanceof Unreachable) { failed++; log("No pool reply: share delivery unconfirmed."); }
            else { rejected++; log(`Share refused: ${error.message}`); }
          });
      },
      step,
    );
  };

  setInterval(() => {
    if (busy) return;
    busy = true;
    (pool ? refreshPool() : refreshSolo())
      .catch((error: Error) => {
        stop();
        log(`Waiting: ${error.message}`);
      })
      .finally(() => (busy = false));
  }, pollMs(pool ?? node));

  const earnings = earningsTracker(node, address);
  liveScreen(
    plain,
    `BRINKCOIN MINER · processor · ${pool ? "pool" : "solo"}`,
    () => [
      ...(showStatistics ? statistics() : [["Statistics", "Hidden · press S to show"] as [string, string]]),
      [pool ? "Pool" : "Node", pool ?? node],
      [pool ? "Shares" : "Blocks found", pool ? `${found} accepted` : String(found)],
      ["Wallet", earnings().replace(/^ · /, "") || "reading the balance..."],
      ["Paying to", address],
    ],
    () => {
      const now = second;
      second = 0;
      rate = now;
      return now;
    },
    "S statistics · Q quit · --plain scrolling log (CPU fallback)",
  );
  minerKeys((key) => {
    if (key === "statistics") {
      if (screen) { showStatistics = !showStatistics; screen.refresh(); }
      else console.log(statistics().map(([name, value]) => `${name.padEnd(14)} ${value}`).join("\n"));
    } else if (key === "quit") {
      stop();
      if (process.stdin.isTTY && !lineReader) process.stdin.setRawMode(false);
      process.stdout.write(`\nMining stopped. This session:\n${statistics().map(([name, value]) => `${name.padEnd(14)} ${value}`).join("\n")}\n`);
      process.exit(0);
    }
  });
  setInterval(() => {
    if (!screen) rate = hashes / 10;
    if (!screen) log(`${formatRate(hashes / 10)} · ${found} ${pool ? "shares accepted" : "blocks found"}${earnings()}`);
    hashes = 0;
  }, 10_000);
}

function workerLoop() {
  const { prefix, bits, start } = workerData as { prefix: string; bits: number; start: number };
  const BATCH = 20_000;
  let nonce = start;
  const loop = () => {
    const end = nonce + BATCH;
    while (nonce < end) {
      const hit = mineChunk(prefix, nonce, end - nonce, bits);
      if (!hit) break;
      parentPort?.postMessage({ hit });
      nonce = hit.nonce + 1;
    }
    nonce = end;
    parentPort?.postMessage({ hashes: BATCH });
    setImmediate(loop);
  };
  loop();
}

// ---------- pool ----------

type Job = { id: string; header: BlockHeader; prefix: string; seen: Set<number>; handed: number; at: number };
type Round = { blockIndex: number; reward: number; kept: number; payouts: Payout[] };

function runPool(o: Options) {
  const dir = flag(o, "data", "brinkcoin-data");
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  const port = Number(flag(o, "port", "8444"));
  const feePct = Math.min(50, Math.max(0, Math.round(Number(flag(o, "fee", "2"))) || 0));
  const store = walletStore(dir);
  const wallets = store.load();
  const wallet = (wallets["pool"] ??= createWallet("pool"));
  store.save(wallets);

  // Every job handed out for the block being searched; fast cards ask for fresh ones.
  const jobs = new Map<string, Job>();
  let current: Job | null = null;
  let shares: Record<string, number> = {};
  const rounds: Round[] = [];
  log(`Pool wallet: ${wallet.address} · fee ${feePct}%`);

  const newJob = async (): Promise<Job> => {
    const header: BlockHeader = await request(`${node}/template?address=${wallet.address}`);
    if (current && current.header.prevHash !== header.prevHash) jobs.clear();
    const job: Job = { id: `${header.index}-${header.timestamp}`, header, prefix: headerPrefix(header), seen: new Set(), handed: 0, at: Date.now() };
    const oldest = jobs.keys().next().value;
    if (jobs.size >= 200 && oldest !== undefined) jobs.delete(oldest);
    jobs.set(job.id, job);
    return job;
  };
  const refresh = async () => {
    const info = await request(`${node}/info`);
    if (current && current.header.prevHash === info.lastHash && Date.now() - current.at < 20_000) return;
    current = await newJob();
  };
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    refresh()
      .catch((error: Error) => log(`Node unreachable: ${error.message}`))
      .finally(() => (busy = false));
  }, pollMs(node));

  // Payments wait in a file until the node has accepted them, so none is lost when the node
  // refuses one for now (it accepts a limited number of waiting transfers per address).
  type Due = Payout & { tx?: Tx };
  const dueFile = join(dir, "pool-payouts.json");
  let due: Due[] = existsSync(dueFile) ? JSON.parse(readFileSync(dueFile, "utf8")) : [];
  // What each miner has earned and not been sent yet: paid in one transfer from POOL_PAYOUT_MIN.
  const owedFile = join(dir, "pool-owed.json");
  let owed: Record<string, Payout> = existsSync(owedFile) ? JSON.parse(readFileSync(owedFile, "utf8")) : {};
  const saveDue = () => writeFileSync(dueFile, JSON.stringify(due));
  let paying = false;
  const payDue = async () => {
    if (paying || due.length === 0) return;
    paying = true;
    try {
      while (due.length > 0) {
        const next = due[0]!;
        if (!next.tx) {
          const info = await request(`${node}/balance?address=${wallet.address}`);
          next.tx = signTx(wallet, next.address, next.amount, TX_FEE, info.nextSeq);
          saveDue();
        }
        try {
          await request(`${node}/tx`, next.tx);
        } catch (error) {
          // A signed payment whose turn has passed was already confirmed in a block.
          if (!(error instanceof Error) || error.message !== "Wrong sequence number.") throw error;
        }
        due.shift();
        saveDue();
        log(`Payout: ${next.amount} ${COIN.symbol} to ${next.address.slice(0, 12)}… (${next.shares} shares)`);
      }
    } catch (error) {
      log(`${due.length} payout(s) waiting: ${error instanceof Error ? error.message : "error"}`);
    } finally {
      paying = false;
    }
  };
  setInterval(() => void payDue(), 15_000);

  const payRound = async (block: Block) => {
    const reward = block.txs[0]?.amount ?? 0;
    const { payouts, kept } = computePayouts(reward, shares, feePct);
    shares = {};
    rounds.unshift({ blockIndex: block.index, reward, kept, payouts });
    rounds.length = Math.min(rounds.length, 50);
    const settled = settleOwed(owed, payouts, TX_FEE, POOL_PAYOUT_MIN);
    owed = settled.owed;
    due.push(...settled.due);
    saveDue();
    writeFileSync(owedFile, JSON.stringify(owed));
    log(`Block #${block.index}: ${reward} ${COIN.symbol} shared, ${kept} kept by the pool.`);
    await payDue();
  };

  const minerAddress = (value: unknown) => {
    if (typeof value !== "string" || !ADDRESS.test(value)) throw new Error("invalid address");
    if (value === wallet.address) throw new Error("the pool's own wallet cannot mine in the pool");
    return value;
  };
  const live = (job: Job | undefined): job is Job =>
    !!job && !!current && job.header.prevHash === current.header.prevHash;

  serve(
    port,
    {
      "GET /job": async (url) => {
        minerAddress(url.searchParams.get("address"));
        if (!current) throw new Error("the pool is waiting for the node");
        let job = current;
        if (url.searchParams.get("fresh")) job = await newJob();
        else if (live(jobs.get(url.searchParams.get("have") ?? ""))) return { same: true };
        const bits = job.header.difficulty;
        return { id: job.id, prefix: job.prefix, blockBits: bits, shareBits: shareDifficulty(bits), nonceStart: job.handed++ * 1e11 };
      },
      "POST /share": async (_url, body: any) => {
        const address = minerAddress(body?.address);
        const job = jobs.get(typeof body?.jobId === "string" ? body.jobId : "");
        if (!live(job)) throw new Error("stale job");
        if (!isInt(body?.nonce)) throw new Error("malformed share");
        if (job.seen.has(body.nonce)) throw new Error("share already counted");
        const hash = hashBlock(job.header, body.nonce);
        const bits = job.header.difficulty;
        if (!meetsDifficulty(hash, shareDifficulty(bits))) throw new Error("share below the pool's difficulty");
        job.seen.add(body.nonce);
        shares[address] = (shares[address] ?? 0) + 1;
        if (!meetsDifficulty(hash, bits)) return { ok: true, block: false };
        const block: Block = { ...job.header, nonce: body.nonce, hash };
        jobs.clear();
        current = null;
        try {
          await request(`${node}/block`, block);
        } catch (error) {
          log(`Block refused by the node: ${error instanceof Error ? error.message : ""}`);
          return { ok: true, block: false };
        }
        await payRound(block).catch((error: Error) => log(`Payout failed: ${error.message}`));
        return { ok: true, block: true };
      },
      "GET /stats": () => ({ address: wallet.address, feePct, shares, rounds }),
    },
    "Pool",
  );
}

// ---------- entry ----------

const HELP = `Brinkcoin (${COIN.symbol}) — node, wallet, miner and pool

  brinkcoin node   [--port 8333] [--peer http://address:8333] [--data folder]
  brinkcoin wallet new <name>
  brinkcoin wallet list
  brinkcoin wallet show <name>
  brinkcoin wallet import <name> <secret key>
  brinkcoin wallet balance <name or address>
  brinkcoin wallet history <name or address>
  brinkcoin wallet send <name> <name or address> <amount> [fee]
  brinkcoin mine   --wallet <name or address> --pool          (the online Brinkcoin pool)
  brinkcoin mine   --wallet <name or address>                 (solo)
  brinkcoin mine   --wallet <name or address> --pool http://address:8444
  brinkcoin mine   --wallet <name or address> --cpu [--threads 4]
  brinkcoin mine   ... --power 60                             (the card works 60% of the time: cooler, quieter)
  brinkcoin mine   ... --card eco                             (the integrated or economical card; default: fast)
  brinkcoin benchmark [--seconds 15] [--card eco] [--power 60] (speed test and earnings estimate; nothing is mined)
  brinkcoin mine   --wallet <name or address> --stratum stratum+tcp://127.0.0.1:3333
  brinkcoin stratum [--port 3333] [--bind 127.0.0.1] [--pool https://mybrinkcoin.com/api/public/pool]
                   [--tls-key private-key.pem --tls-cert certificate.pem]
  brinkcoin pool   [--port 8444] [--fee 2] [--node url]
  brinkcoin wallet-app [--text]                               (the wallet, in a window, also a node on port 8333; --text for the text menu, --no-node, --node-port, --peer http://other-node:8333)
  brinkcoin ai <name>                                         (your AI credit)
  brinkcoin ai <name> topup <amount>                          (move BRK to your AI credit)
  brinkcoin ai <name> ask "your question" [--miners]          (one answer from Brink AI)
  brinkcoin lend <name> [--model name] [--ollama url]         (lend your graphics card to Brink AI, earn BRK)
  brinkcoin rpc    [--port 8332] [--bind 127.0.0.1] [--rpcuser name --rpcpassword secret]
                                                              (connection for exchanges, Bitcoin-style commands)

Mining uses the graphics card (Nvidia, AMD or Intel) when there is one,
otherwise the processor. Add --cpu to force the processor.
The miner shows a live screen (speed, shares, estimate, balance); add --plain for a plain scrolling log.
Mining also accepts: brinkcoin --algorithm brinkhash --pool <HTTP URL> --wallet <address> --worker rig-1
Worker is a local label; the pool pays by BRK address. One GPU at a time.
On the live screen: S toggles device statistics, P pauses or resumes, + and - change the card's power, Q stops with a summary.
A card that stops answering is restarted by the miner itself.

Without --node, the programs talk to the online node of the Brinkcoin site.
Wallets are kept in the brinkcoin-data folder (or --data folder).`;

// One reader for the whole life of the program. Opening and closing a reader for every question
// made the keyboard stop answering after a few of them, on Windows above all.
let lineReader: ReturnType<typeof createInterface> | null = null;
async function ask(question: string): Promise<string> {
  if (!lineReader) {
    const reader = createInterface({ input: process.stdin, output: process.stdout });
    reader.on("close", () => {
      if (lineReader === reader) lineReader = null;
    });
    lineReader = reader;
  }
  return (await lineReader.question(question)).trim();
}

const MENU = `
==============================================
  BRINKCOIN (${COIN.symbol}) — what do you want to do?
==============================================
  1. Mine in the Brinkcoin pool (steady, shared rewards)
  2. Mine solo (the whole block reward, when you find one)
  3. See my wallets and balances
  4. Create a new wallet
  5. Send ${COIN.symbol}
  6. See my activity
  7. Show my address and secret key
  8. Open my own pool
  9. See all commands
  A. Ask Brink AI (paid in ${COIN.symbol})
  G. Lend my graphics card to Brink AI (earn ${COIN.symbol})
  B. Test my card's speed (nothing is mined)
  0. Quit
`;

/** Shown when the program is opened without a command, for example by a double-click. */
async function runMenu() {
  inMenu = true;
  const dir = "brinkcoin-data";
  const wallet = (action: string, ...args: string[]) => runWallet({ args: [action, ...args], flags: {} });
  /** The wallet to use: the only one, a new one named "main", or the one the user names. */
  const pick = async (): Promise<string> => {
    const store = walletStore(dir);
    const names = Object.keys(store.load()).filter((name) => name !== "pool");
    if (names.length === 0) {
      console.log(`You have no wallet yet: creating one, named "main".`);
      await wallet("new", "main");
      console.log(`Keep a copy of the ${dir} folder: without it, your coins are lost.`);
      return "main";
    }
    if (names.length === 1) return names[0] ?? "main";
    return (await ask(`Which wallet? (${names.join(", ")}): `)) || (names[0] ?? "main");
  };
  const copy = keepChainCopy(dir, DEFAULT_NODE);
  for (;;) {
    console.log(MENU);
    console.log(
      copy.tip().index > 0
        ? `  Blockchain on this computer: block ${copy.tip().index}, kept in sync while the program is open.\n`
        : "  Blockchain on this computer: syncing in the background.\n",
    );
    const choice = await ask("Type a number, then Enter: ");
    try {
      if (choice === "0") return;
      else if (choice === "1" || choice === "2") {
        const name = await pick();
        const typed = await ask("Graphics card power, 10 to 100 % (Enter = 100): ");
        const power = Math.min(100, Math.max(10, Number(typed) || 100));
        console.log("To stop mining, close this window.");
        await runMiner({ args: [], flags: { wallet: [name], power: [String(power)], ...(choice === "1" ? { pool: ["true"] } : {}) } });
        // Mining goes on in the background: the menu must not come back over its messages.
        await new Promise(() => {});
      } else if (choice === "3") await wallet("list");
      else if (choice === "4") await wallet("new", await ask("Name of the new wallet: "));
      else if (choice === "5") {
        const from = await pick();
        const to = await ask("Recipient address (it starts with BRK): ");
        const amount = await ask(`Amount in ${COIN.symbol}: `);
        if (!(Number(amount) > 0)) fail("the amount must be a number above zero.");
        await wallet("send", from, to, amount);
      } else if (choice === "6") await wallet("history", await pick());
      else if (choice === "7") await wallet("show", await pick());
      else if (choice === "8") {
        console.log("To stop the pool, close this window.");
        runPool({ args: [], flags: {} });
        await new Promise(() => {});
      } else if (choice === "9") console.log(HELP);
      else if (/^a$/i.test(choice)) {
        const name = await pick();
        const chosen = walletStore(dir).load()[name] ?? fail("wallet not found.");
        await aiChat(DEFAULT_NODE, chosen);
        continue;
      } else if (/^g$/i.test(choice)) {
        const name = await pick();
        console.log("To stop lending your card, close this window.");
        await runLend({ args: [name], flags: {} });
      }
      else if (/^b$/i.test(choice)) await runBenchmark({ args: [], flags: {} });
      else console.log("Not understood: type one of the numbers in the menu.");
    } catch (error) {
      console.log(`\nError: ${error instanceof Error ? error.message : String(error)}`);
    }
    await ask("\nPress Enter to go back to the menu...");
  }
}

// ---------- a verified copy of the chain on this computer ----------

/** After this long without a sign of life, another program may take over the syncing. */
const LOCK_STALE_MS = 25_000;

/**
 * Keeps a copy of the blockchain in the data folder, one block per line in chain.jsonl.
 * The copy stays on disk between two launches: only the blocks that are missing are downloaded,
 * each one checked before it is kept. When several Brinkcoin programs are open on this computer,
 * one of them downloads and the others read the same file.
 */
type PeerNote = {
  url: string;
  /** The node this copy follows first; the others are extra nodes the user added. */
  main: boolean;
  state: "in sync" | "behind" | "other branch" | "unreachable" | "refused";
  height: number | null;
  note: string;
  at: number;
};
/** Another Brinkcoin program on this computer is the one writing the chain copy. */
const NOT_WRITER = "another Brinkcoin program on this computer is writing the chain copy";
/** How many blocks a node hands to a node that is behind, each time it looks. */
const PUSH_BLOCKS = 30;

/**
 * options.primary: this program is a node, so it is the one that writes the copy when a miner is
 * open too. options.peers: other nodes to compare with, besides the main one.
 */
function openChainCopy(
  dir: string,
  node: string,
  quiet = false,
  options: { primary?: boolean; peers?: () => string[] } = {},
) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "chain.jsonl");
  const lockFile = join(dir, "chain.lock");
  const oldFile = join(dir, "wallet-chain.json");
  const say = (text: string) => {
    if (!quiet) console.log(text);
  };
  let chain: Block[] = [createGenesis()];
  /** How many bytes of the file are already in memory. */
  let offset = 0;
  const tip = () => chain[chain.length - 1]!;
  const line = (block: Block) => `${JSON.stringify(block)}\n`;
  /** A block already verified when it was saved: only its place and its own hash are checked again. */
  const linked = (block: Block) =>
    block.index === tip().index + 1 && block.prevHash === tip().hash && block.hash === hashBlock(block, block.nonce);

  /** Writes the whole copy again; only needed when blocks had to be dropped. */
  const rewrite = () => {
    const text = chain.slice(1).map(line).join("");
    writeFileSync(`${file}.tmp`, text);
    renameSync(`${file}.tmp`, file);
    offset = Buffer.byteLength(text);
  };
  /** Reads the blocks added to the file since last time. False when the file does not continue this copy. */
  const readNew = (): boolean => {
    if (!existsSync(file)) return offset === 0;
    const size = statSync(file).size;
    if (size < offset) return false;
    if (size === offset) return true;
    const buffer = Buffer.alloc(size - offset);
    const fd = openSync(file, "r");
    try {
      readSync(fd, buffer, 0, buffer.length, offset);
    } finally {
      closeSync(fd);
    }
    const text = buffer.toString("utf8");
    const end = text.lastIndexOf("\n");
    if (end < 0) return true;
    for (const row of text.slice(0, end).split("\n")) {
      let block: unknown;
      try {
        block = JSON.parse(row);
      } catch {
        return false;
      }
      if (!isBlock(block) || !linked(block)) return false;
      chain.push(block);
      offset += Buffer.byteLength(row) + 1;
    }
    return true;
  };
  const reload = () => {
    chain = [createGenesis()];
    offset = 0;
    return readNew();
  };

  // Only one program writes the file at a time; it leaves a dated note the others can read.
  let holder = false;
  /** True only when the system says for sure that the program that left the note is closed. */
  const gone = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return false;
    } catch (error) {
      return (error as { code?: string } | null)?.code === "ESRCH";
    }
  };
  const hold = (): boolean => {
    const stamp = `${process.pid} ${Date.now()}${options.primary ? " node" : ""}`;
    const owner = () => {
      try {
        const [pid, at, role] = readFileSync(lockFile, "utf8").split(" ");
        return { pid: Number(pid), at: Number(at), node: role === "node" };
      } catch {
        return null;
      }
    };
    try {
      if (holder) {
        // Someone took over while this program was asleep: let them carry on.
        if (owner()?.pid === process.pid) writeFileSync(lockFile, stamp);
        else holder = false;
        return holder;
      }
      try {
        writeFileSync(lockFile, stamp, { flag: "wx" });
        holder = true;
      } catch {
        const current = owner();
        // A node takes the writing over from a miner: the miner may be following this very node.
        const yields = options.primary === true && !current?.node;
        if (!current || yields || current.pid === process.pid || !(Date.now() - current.at < LOCK_STALE_MS) || gone(current.pid)) {
          writeFileSync(lockFile, stamp);
          holder = owner()?.pid === process.pid;
        }
      }
    } catch {
      holder = false;
    }
    return holder;
  };
  process.on("exit", () => {
    try {
      if (holder && existsSync(lockFile)) unlinkSync(lockFile);
    } catch {
      // The note goes stale by itself.
    }
  });

  // The copy saved by an earlier version of the program is carried over once.
  if (!existsSync(file) && existsSync(oldFile)) {
    try {
      const saved: unknown = JSON.parse(readFileSync(oldFile, "utf8"));
      if (Array.isArray(saved)) {
        for (const block of saved.slice(1)) {
          if (!isBlock(block) || !linked(block)) break;
          chain.push(block);
        }
      }
      rewrite();
      unlinkSync(oldFile);
    } catch {
      chain = [createGenesis()];
    }
  } else if (!readNew()) {
    say("The end of the blockchain copy on this computer cannot be read: only that part will be downloaded again.");
  }
  if (tip().index > 0) say(`Blockchain copy found on this computer: ${tip().index} blocks. Fetching only what is new.`);

  let synced = false;
  let running: Promise<boolean> | null = null;
  const notes = new Map<string, PeerNote>();
  const LOST = new Error(NOT_WRITER);
  /** Stops the work in hand when another program took the writing over. */
  const own = () => {
    if (!hold()) throw LOST;
  };
  const append = (blocks: readonly Block[]) => {
    const text = blocks.map(line).join("");
    appendFileSync(file, text);
    offset += Buffer.byteLength(text);
  };
  const sources = () => [node, ...(options.peers?.() ?? []).filter((url) => url !== node)];

  /** Every block of a node from a given number up to its latest one. */
  const blocksFrom = async (source: string, from: number, upTo: number) => {
    const blocks: Block[] = [];
    while (from + blocks.length <= upTo) {
      const page: unknown = await request(`${source}/chain?from=${from + blocks.length}`);
      if (!Array.isArray(page) || !page.every(isBlock)) throw new Error("unreadable blocks");
      if (page.length === 0) break;
      blocks.push(...page);
    }
    return blocks;
  };

  /**
   * The node holds a branch this copy does not continue. Its blocks are checked one by one from
   * the last block both share, and the copy moves over only when that branch holds more work.
   */
  const weigh = async (source: string, height: number, main: boolean, tell: (text: string) => void): Promise<PeerNote["state"]> => {
    for (let back = 20; ; back *= 4) {
      const from = Math.max(0, Math.min(tip().index, height) - back);
      const theirs = await blocksFrom(source, from, height);
      own();
      if (theirs[0]?.index !== from) throw new Error("unreadable blocks");
      if (theirs[0].hash !== chain[from]?.hash) {
        if (from === 0) throw new Error("it keeps another chain, not Brinkcoin's");
        continue;
      }
      let fork = from;
      while (fork <= tip().index && theirs[fork - from]?.hash === chain[fork]?.hash) fork++;
      const branch = theirs.slice(fork - from);
      if (branch.length === 0) return "behind";
      const candidate = chain.slice(0, fork);
      for (const block of branch) {
        const reason = checkBlock(candidate, block) ?? checkTime(candidate[candidate.length - 1], block);
        if (reason) throw new Error(`block #${block.index} of its branch refused (${reason})`);
        candidate.push(block);
      }
      if (!shouldSwitchBranch(chain.slice(fork), branch, main)) return "other branch";
      const dropped = chain.length - fork;
      chain = candidate;
      rewrite();
      if (dropped > 0) tell(`Moved to the branch with more work: the last ${dropped} block${dropped > 1 ? "s" : ""} replaced.`);
      return "in sync";
    }
  };

  /** Takes from one node what this copy lacks; says where that node stands. */
  const pull = async (source: string, main: boolean, tell: (text: string) => void, progress: boolean): Promise<Pick<PeerNote, "state" | "height" | "note">> => {
    const info = await request(`${source}/info`, undefined, 10_000);
    if (!isInt(info?.height) || !isStr(info?.lastHash)) throw new Error("unreadable answer from the node");
    const height: number = info.height;
    const same = () => chain[height]?.hash === info.lastHash;
    let forked = false;
    let added = 0;
    // The node continues this copy: its new blocks are checked and kept one by one.
    while (tip().index < height && !forked) {
      const page: unknown = await request(`${source}/chain?from=${tip().index + 1}`);
      own();
      if (!Array.isArray(page) || page.length === 0 || !page.every(isBlock)) throw new Error("unreadable blocks");
      const fresh: Block[] = [];
      for (const block of page) {
        if (block.index <= tip().index) {
          if (chain[block.index]?.hash === block.hash) continue;
          forked = true;
          break;
        }
        if (block.index === tip().index + 1 && block.prevHash !== tip().hash) {
          forked = true;
          break;
        }
        const reason = checkBlock(chain, block) ?? checkTime(tip(), block);
        if (reason) throw new Error(`block #${block.index} refused (${reason})`);
        chain.push(block);
        fresh.push(block);
      }
      if (fresh.length > 0) append(fresh);
      added += fresh.length;
      if (progress) process.stdout.write(`\rSyncing: block ${tip().index} of ${height}   `);
      if (fresh.length === 0 && !forked) break;
    }
    if (added > 0 && progress) process.stdout.write("\n");
    if (!forked && same()) {
      if (tip().index === height) return { state: "in sync", height, note: "" };
      // The node is behind on the same chain: a node hands it the blocks it lacks.
      let sent = 0;
      if (options.primary) {
        for (let i = height + 1; i <= tip().index && sent < PUSH_BLOCKS; i++, sent++) await request(`${source}/block`, chain[i]);
      }
      const left = tip().index - height - sent;
      return { state: left > 0 ? "behind" : "in sync", height: height + sent, note: sent > 0 ? `${sent} block${sent > 1 ? "s" : ""} handed over` : "" };
    }
    const state = await weigh(source, height, main, tell);
    return { state, height, note: state === "other branch" ? "its branch holds less work than this copy" : "" };
  };

  /** Compares this copy with every node it knows, the main one first. */
  const run = async (silent: boolean): Promise<boolean> => {
    const tell = (text: string) => {
      if (!silent) say(text);
    };
    const before = tip().index;
    try {
      if (!hold()) {
        // Another Brinkcoin program on this computer is syncing: read what it saved.
        if (!readNew()) reload();
        synced = true;
        tell(`Blockchain up to date: ${tip().index} blocks (kept in sync by the other Brinkcoin program that is open).`);
        return synced;
      }
      // Whatever is in the file after the last good block is cut off before anything is added.
      if (!readNew()) reload();
      if (existsSync(file) && statSync(file).size !== offset) truncateSync(file, offset);
      let reached = false;
      for (const source of sources()) {
        const main = source === node;
        try {
          const result = await pull(source, main, tell, main && !silent && !quiet);
          notes.set(source, { url: source, main, ...result, at: Date.now() });
          if (result.state !== "other branch") reached = true;
        } catch (error) {
          if (error === LOST) throw error;
          const note = error instanceof Error ? error.message : String(error);
          notes.set(source, { url: source, main, state: error instanceof Unreachable ? "unreachable" : "refused", height: notes.get(source)?.height ?? null, note, at: Date.now() });
          if (main) {
            tell(`\nCould not sync: ${note}`);
            tell(`Keeping the copy on this computer (${tip().index} blocks).`);
          }
        }
      }
      synced = reached;
      const gained = tip().index - before;
      if (synced) tell(`Blockchain up to date: ${tip().index} blocks verified${gained > 0 ? ` (${gained} new)` : ""}.`);
    } catch {
      // Another program took the writing over in the middle: follow what it saves.
      reload();
      synced = false;
    }
    return synced;
  };
  const sync = (silent = false): Promise<boolean> => {
    running ??= run(silent).finally(() => (running = null));
    return running;
  };
  /** Keeps syncing for as long as the program is open. */
  const keep = (everyMs: number, after?: () => void) => {
    const timer = setInterval(() => void sync(true).then(after), everyMs);
    timer.unref?.();
  };
  const waiting = async (): Promise<Tx[]> => {
    const list: unknown = await request(`${node}/pending`).catch(() => []);
    return Array.isArray(list) ? list.filter(isTx) : [];
  };
  /** A node adds a block it was handed: null when kept, "known", or why it is refused. */
  const accept = (block: Block): string | null => {
    if (!hold()) return NOT_WRITER;
    if (!readNew()) reload();
    if (existsSync(file) && statSync(file).size !== offset) truncateSync(file, offset);
    if (block.index <= tip().index) {
      return chain[block.index]?.hash === block.hash ? "known" : "Another block already holds this place.";
    }
    const reason = checkBlock(chain, block) ?? checkTime(tip(), block);
    if (reason) return reason;
    chain.push(block);
    append([block]);
    return null;
  };
  const peers = (): PeerNote[] => sources().flatMap((url) => notes.get(url) ?? []);
  return { chain: () => chain, tip, sync, keep, waiting, isSynced: () => synced, accept, peers, isWriter: () => holder };
}

/** How often an open program looks for new blocks. */
const SYNC_EVERY_MS = 10_000;
let background: ReturnType<typeof openChainCopy> | null = null;
/** The miner keeps the copy of the chain up to date too, quietly, while it is open. */
function keepChainCopy(dir: string, node: string) {
  if (background) return background;
  background = openChainCopy(dir, node, true);
  void background.sync(true);
  background.keep(SYNC_EVERY_MS);
  return background;
}

// ---------- wallet program: keeps its own verified copy of the chain ----------

const WALLET_MENU = `
==============================================
  BRINKCOIN WALLET (${COIN.symbol})
==============================================
  1. Receive ${COIN.symbol} (show my address)
  2. Send ${COIN.symbol}
  3. See my balance
  4. See my activity
  5. Sync the blockchain now
  6. Switch wallet, create or import one
  7. Show my secret key
  8. Contacts (save addresses under a name)
  9. Back up my wallets to a file
  A. Ask Brink AI (paid in ${COIN.symbol})
  E. Export my activity to a file (opens in Excel)
  N. See the network (block, difficulty, reward, speed)
  0. Quit
`;

function contactStore(dir: string) {
  const file = join(dir, "contacts.json");
  const load = (): Record<string, string> => {
    try {
      const saved: unknown = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
      return saved && typeof saved === "object" ? (saved as Record<string, string>) : {};
    } catch {
      return {};
    }
  };
  return { load, save: (contacts: Record<string, string>) => writeFileSync(file, JSON.stringify(contacts, null, 2)) };
}

async function runWalletApp(o: Options) {
  inMenu = true;
  const dir = flag(o, "data", "brinkcoin-data");
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  const store = walletStore(dir);
  const contacts = contactStore(dir);
  const copy = openChainCopy(dir, node);
  const { tip, sync, waiting } = copy;

  let name = Object.keys(store.load()).find((n) => n !== "pool");
  if (!name) {
    name = "main";
    const wallets = store.load();
    wallets[name] = createWallet(name);
    store.save(wallets);
    console.log(`Your wallet "${name}" was just created in ${store.file}`);
    console.log(`Keep a copy of the ${dir} folder: without it, your coins are lost.`);
  }
  const mine = (): Wallet => store.load()[name ?? ""] ?? fail("wallet not found.");
  /** A contact's name, a wallet on this computer or a full address. */
  const recipient = (text: string): string => contacts.load()[text] ?? resolveAddress(dir, text);
  const label = (address: string): string => {
    const known = Object.entries(contacts.load()).find(([, a]) => a === address);
    return known ? `${known[0]} (${address})` : address;
  };

  await sync();
  // Keeps the copy fresh in the background and says so when coins arrive.
  let seenBalance = getBalance(copy.chain(), mine().address);
  let news = "";
  copy.keep(SYNC_EVERY_MS, () => {
    const now = getBalance(copy.chain(), mine().address);
    if (now > seenBalance) news = `You received ${now - seenBalance} ${COIN.symbol} since you last looked.`;
    if (now < seenBalance) news = "";
    seenBalance = now;
  });

  for (;;) {
    console.log(WALLET_MENU);
    const balanceNow = getBalance(copy.chain(), mine().address);
    console.log(`  Wallet: ${name} · ${balanceNow} ${COIN.symbol} · ${copy.isSynced() ? `in sync, block ${tip().index}` : `block ${tip().index}, node not reachable right now`}`);
    if (news) console.log(`  ${news}`);
    news = "";
    seenBalance = balanceNow;
    console.log("");
    const choice = await ask("Type a number, then Enter: ");
    try {
      const wallet = mine();
      const chain = copy.chain();
      if (choice === "0") return;
      else if (choice === "1") {
        console.log(`\nYour address: ${wallet.address}`);
        console.log("Give this address to whoever is sending you coins. They arrive in the next block, about a minute after they are sent.");
      } else if (choice === "2") {
        if (!(await sync())) fail("the node must be reachable to send.");
        const pending = await waiting();
        const spendable = getSpendable(copy.chain(), pending, wallet.address);
        console.log(`A transfer costs ${TX_FEE} ${COIN.symbol}, paid to the miner. Adding AI credit (A in the menu) is free.`);
        const names = Object.keys(contacts.load());
        if (names.length > 0) console.log(`Your contacts: ${names.join(", ")}`);
        const to = recipient(await ask("Recipient (a contact's name or an address starting with BRK): "));
        const fee = requiredFee(wallet.address, to);
        const most = Math.max(0, spendable - fee);
        console.log(`You can send up to ${most} ${COIN.symbol}${fee > 0 ? ` (+${fee} ${COIN.symbol} fee)` : " (no fee to Brink AI)"}.`);
        const typed = await ask(`Amount in ${COIN.symbol} (or "all"): `);
        const amount = /^all$/i.test(typed) ? most : Number(typed);
        const tx = signTx(wallet, to, amount, fee, getNextSeq(copy.chain(), pending, wallet.address));
        const reason = checkNewTx(copy.chain(), pending, tx);
        if (reason) fail(reason);
        const sure = await ask(`Send ${amount} ${COIN.symbol} to ${label(to)}${fee > 0 ? `, plus ${fee} ${COIN.symbol} fee` : ""}? (yes / no): `);
        if (!/^y(es)?$/i.test(sure)) console.log("Transfer cancelled.");
        else {
          await request(`${node}/tx`, tx);
          console.log("Transfer signed and sent. It will be confirmed in the next block.");
          console.log(`Transfer number: ${tx.id}`);
        }
      } else if (choice === "3") {
        await sync();
        const balance = getBalance(copy.chain(), wallet.address);
        const spendable = getSpendable(copy.chain(), await waiting(), wallet.address);
        console.log(`Balance: ${balance} ${COIN.symbol}${spendable !== balance ? ` (${spendable} available, the rest is leaving in a waiting transfer)` : ""}`);
      } else if (choice === "4") {
        await sync();
        const entries = txHistory(copy.chain(), await waiting(), wallet.address);
        if (entries.length === 0) console.log("No activity.");
        for (const e of entries.slice(0, 40)) {
          const other = e.direction === "in" ? (e.tx.from === null ? "mining reward" : label(e.tx.from)) : label(e.tx.to);
          const where =
            e.blockIndex === null ? "waiting" : `block #${e.blockIndex}, ${tip().index - e.blockIndex + 1} confirmation(s)`;
          console.log(`${e.direction === "in" ? "+" : "-"}${String(e.tx.amount).padEnd(8)} ${where.padEnd(34)} ${other}`);
        }
        if (entries.length > 40) console.log(`... and ${entries.length - 40} older ones.`);
      } else if (choice === "5") await sync();
      else if (choice === "6") {
        const names = Object.keys(store.load());
        console.log(`Wallets on this computer: ${names.join(", ")}`);
        const wanted = await ask("Name of the wallet to use (a new name creates one): ");
        if (!wanted) fail("give a name.");
        if (!store.load()[wanted]) {
          const secret = await ask("Secret key to import (leave empty to create a brand new wallet): ");
          const created = secret ? importWallet(wanted, secret) : createWallet(wanted);
          if (!created) fail("this secret key is not valid.");
          const wallets = store.load();
          wallets[wanted] = created;
          store.save(wallets);
          console.log(`Wallet "${wanted}" saved. Address: ${created.address}`);
        }
        name = wanted;
        seenBalance = getBalance(chain, mine().address);
      } else if (/^a$/i.test(choice)) {
        await aiChat(node, wallet);
        continue;
      } else if (/^e$/i.test(choice)) {
        await sync();
        const entries = txHistory(copy.chain(), await waiting(), wallet.address);
        const rows = entries.map((e) => {
          const other = e.direction === "in" ? (e.tx.from ?? "mining reward") : e.tx.to;
          return [e.blockIndex ?? "waiting", e.direction === "in" ? "received" : "sent", e.tx.amount, e.tx.fee, other, e.tx.id].join(",");
        });
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const target = join(dir, `activity-${name}-${stamp}.csv`);
        writeFileSync(target, ["block,direction,amount,fee,other party,transfer number", ...rows].join("\n") + "\n");
        console.log(`${entries.length} line(s) written to ${target}`);
      } else if (/^n$/i.test(choice)) {
        const stats = await request(`${node}/stats`);
        console.log(`Block          : ${stats.height}`);
        console.log(`Difficulty     : ${stats.difficultyBits} bits`);
        console.log(`Network speed  : ${formatRate(stats.networkHashrate)}`);
        console.log(`Block reward   : ${stats.blockReward} ${COIN.symbol}`);
        console.log(`Mined so far   : ${stats.supply} ${COIN.symbol}`);
        console.log(`On this computer: block ${tip().index}${copy.isSynced() ? ", in sync" : ""}`);
      } else if (choice === "7") {
        console.log(`Address    : ${wallet.address}`);
        console.log(`Secret key : ${wallet.secretKey}   (never show it to anyone)`);
      } else if (choice === "8") {
        const list = contacts.load();
        const names = Object.keys(list);
        if (names.length === 0) console.log("No contact yet.");
        for (const n of names) console.log(`${n.padEnd(16)} ${list[n] ?? ""}`);
        const who = await ask("\nName to add or remove (leave empty to go back): ");
        if (who) {
          if (list[who]) {
            const sure = await ask(`Remove "${who}"? (yes / no): `);
            if (/^y(es)?$/i.test(sure)) delete list[who];
          } else {
            const address = await ask(`Address of ${who} (it starts with BRK): `);
            if (!ADDRESS.test(address)) fail("this is not a Brinkcoin address.");
            list[who] = address;
          }
          contacts.save(list);
          console.log("Contacts saved.");
        }
      } else if (choice === "9") {
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const target = join(dir, `wallets-backup-${stamp}.json`);
        writeFileSync(target, JSON.stringify(store.load(), null, 2), { mode: 0o600 });
        console.log(`Backup written to ${target}`);
        console.log("Copy this file to a USB key or another safe place. Whoever has it can spend your coins.");
      } else console.log("Not understood: type one of the numbers in the menu.");
    } catch (error) {
      console.log(`\nError: ${error instanceof Error ? error.message : String(error)}`);
    }
    await ask("\nPress Enter to go back to the menu...");
  }
}

// ---------- wallet window: the wallet in a page served to the browser on this computer ----------

/** Opens an address in the default browser. Returns false when that could not even be tried. */
function openBrowser(url: string): boolean {
  try {
    const [command, args] =
      process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : process.platform === "darwin"
          ? ["open", [url]]
          : ["xdg-open", [url]];
    const child = spawn(command as string, args as string[], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

const WALLET_NAME = /^[A-Za-z0-9_-]{1,30}$/;

const MAX_PEERS = 8;
/** The other nodes this node compares its chain with: the ones saved in the window plus any --peer given at launch. */
function peerStore(dir: string, o: Options) {
  const file = join(dir, "peers.json");
  const given = (o.flags["peer"] ?? []).flatMap((list) => list.split(",")).map(trimUrl).filter((url) => /^https?:\/\//.test(url));
  const saved = (): string[] => {
    try {
      const list: unknown = JSON.parse(readFileSync(file, "utf8"));
      return Array.isArray(list) ? list.filter(isStr).slice(0, MAX_PEERS) : [];
    } catch {
      return [];
    }
  };
  return {
    load: () => [...new Set([...saved(), ...given])],
    save: (list: string[]) => writeFileSync(file, JSON.stringify(list, null, 2)),
  };
}

/** An open wallet looks for new blocks this often, so the node it runs stays close to the newest block. */
const WALLET_NODE_SYNC_MS = 4000;

/**
 * The wallet is also a node: it hands the blocks it verified to any Brinkcoin program that asks,
 * on this computer or another one, and passes new transfers and blocks on to the node it follows
 * after checking them itself. It never touches the wallet keys.
 */
async function serveWalletNode(
  o: Options,
  copy: ReturnType<typeof openChainCopy>,
  upstream: string,
  pending: () => Tx[],
  setPending: (list: Tx[]) => void,
  /** Keeps a transfer on this node until the main node can be reached again. */
  holdTx: (tx: Tx) => void,
  others: () => string[],
) {
  const port = Number(flag(o, "node-port", "8333"));
  let answered = 0;
  let kept = 0;
  /** Hands a block or a transfer to the other nodes this one knows, without waiting for them. */
  const relay = (path: string, body: unknown) => {
    for (const url of others()) request(url + path, body, 8000).catch(() => {});
  };
  const chain = () => copy.chain();
  const address = (url: URL) => {
    const value = url.searchParams.get("address") ?? "";
    if (!ADDRESS.test(value)) throw new Error("invalid address");
    return value;
  };
  const routes: Record<string, Handler> = {
    "GET /info": () => ({
      coin: COIN,
      height: copy.tip().index,
      lastHash: copy.tip().hash,
      lastTime: copy.tip().timestamp,
      difficulty: nextDifficulty(chain()),
      pending: pending().length,
      peers: [upstream, ...others()],
      synced: copy.isSynced(),
      work: chainWork(chain()).toString(),
    }),
    "GET /chain": (url) => {
      const from = Math.max(0, Number(url.searchParams.get("from")) || 0);
      return chain().slice(from, from + PAGE);
    },
    "GET /pending": () => pending(),
    "GET /balance": (url) => {
      const a = address(url);
      return {
        address: a,
        balance: getBalance(chain(), a),
        spendable: getSpendable(chain(), pending(), a),
        nextSeq: getNextSeq(chain(), pending(), a),
      };
    },
    "GET /history": (url) => txHistory(chain(), pending(), address(url)).slice(0, 100),
    "GET /template": (url) => buildCandidate(chain(), pending(), address(url), Date.now()),
    "GET /stats": () => request(`${upstream}/stats`),
    "POST /tx": async (_url, body) => {
      if (!isTx(body)) throw new Error("malformed transaction");
      if (pending().some((tx) => tx.id === body.id)) return { ok: true, known: true };
      const reason = checkNewTx(chain(), pending(), body, copy.tip().index + 1);
      if (reason) throw new Error(reason);
      relay("/tx", body);
      try {
        const result = await request(`${upstream}/tx`, body);
        setPending(await copy.waiting());
        return result;
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        // The main node is away: the transfer waits here and is offered to miners using this node.
        holdTx(body);
        return { ok: true, held: true };
      }
    },
    "POST /block": async (_url, body) => {
      if (!isBlock(body)) throw new Error("malformed block");
      const tip = copy.tip();
      if (body.index <= tip.index) {
        if (chain()[body.index]?.hash === body.hash) return { ok: true, known: true };
        throw new Error("Another block already holds this place.");
      }
      const reason = checkBlock(chain(), body) ?? checkTime(tip, body);
      if (reason) throw new Error(reason);
      // While the main node answers, it has the last word; when it is away, this node carries on alone.
      let result: unknown = null;
      let away = false;
      try {
        result = await request(`${upstream}/block`, body);
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
        away = true;
      }
      const local = copy.accept(body);
      if (local === null) kept++;
      if (away && local !== null && local !== "known") {
        throw new Error(local === NOT_WRITER ? `The main node cannot be reached and ${NOT_WRITER}. Close the other program, or try again later.` : local);
      }
      relay("/block", body);
      if (away) return { ok: true, height: body.index, held: true };
      await copy.sync(true);
      return result;
    },
  };
  const server = createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") return reply(res, 204, null);
      const url = new URL(req.url ?? "/", "http://localhost");
      const handler = routes[`${req.method} ${url.pathname}`];
      if (!handler) return reply(res, 404, { error: "unknown address" });
      const body = req.method === "POST" ? await readBody(req) : null;
      const result = await handler(url, body);
      answered++;
      reply(res, 200, result);
    } catch (error) {
      reply(res, 400, { error: error instanceof Error ? error.message : "error" });
    }
  });
  const started = await new Promise<boolean>((resolve) => {
    server.once("error", () => resolve(false));
    server.listen(port, "0.0.0.0", () => resolve(true));
  });
  if (!started) {
    console.log(`The node could not start: port ${port} is already used on this computer. The wallet works without it.`);
    return null;
  }
  server.on("error", () => {});
  /** The address other computers on the same network can use. */
  const lan = (): string | null => {
    for (const list of Object.values(networkInterfaces())) {
      for (const net of list ?? []) if (net.family === "IPv4" && !net.internal) return `http://${net.address}:${port}`;
    }
    return null;
  };
  return { port, lan, answered: () => answered, kept: () => kept };
}

/**
 * The wallet with a real window. The program keeps the keys and the copy of the chain; the page
 * only shows them and asks for actions. It listens on this computer alone, and every request must
 * carry the key printed in the address the program opened.
 */
async function runWalletWindow(o: Options) {
  inMenu = true;
  const dir = flag(o, "data", "brinkcoin-data");
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  const store = walletStore(dir);
  const contacts = contactStore(dir);
  const nodeOff = flag(o, "no-node", "") === "true";
  const peerList = peerStore(dir, o);
  const copy = openChainCopy(dir, node, true, { primary: !nodeOff, peers: () => peerList.load().filter((url) => url !== node) });
  const { tip, sync, waiting } = copy;

  let name = Object.keys(store.load()).find((n) => n !== "pool") ?? "";
  if (!name) {
    name = "main";
    const wallets = store.load();
    wallets[name] = createWallet(name);
    store.save(wallets);
    console.log(`Your wallet "${name}" was just created in ${store.file}`);
    console.log(`Keep a copy of the ${dir} folder: without it, your coins are lost.`);
  }
  const mine = (): Wallet => store.load()[name] ?? fail("wallet not found.");
  const label = (address: string): string => {
    const known = Object.entries(contacts.load()).find(([, a]) => a === address);
    if (known) return known[0];
    if (address === AI_ADDRESS) return "Brink AI";
    const own = Object.values(store.load()).find((w) => w.address === address);
    return own ? `${own.name} (yours)` : address;
  };
  const text = (value: unknown, what: string): string => {
    if (typeof value !== "string" || value.length === 0 || value.length > 4000) throw new Error(`Give ${what}.`);
    return value;
  };
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

  console.log("Reading the blockchain kept on this computer...");
  await sync(true);
  let seenBalance = getBalance(copy.chain(), mine().address);
  let news = "";
  let pending: Tx[] = [];
  let network: { hashrate: number; reward: number } | null = null;
  /** Transfers handed to this node while the main node could not be reached. */
  let held: Tx[] = [];
  const withHeld = (remote: Tx[]) => {
    const list = remote.slice();
    held = held.filter((tx) => {
      if (list.some((known) => known.id === tx.id)) return true;
      if (checkNewTx(copy.chain(), list, tx, tip().index + 1) !== null) return false;
      list.push(tx);
      return true;
    });
    return list;
  };
  const follow = async () => {
    for (const tx of held) await request(`${node}/tx`, tx).catch(() => {});
    pending = withHeld(await waiting());
    const stats = await request(`${node}/stats`).catch(() => null);
    if (stats) network = { hashrate: Number(stats.networkHashrate) || 0, reward: Number(stats.blockReward) || 0 };
    const now = getBalance(copy.chain(), mine().address);
    if (now > seenBalance) news = `You received ${now - seenBalance} ${COIN.symbol}.`;
    seenBalance = now;
  };
  await follow();
  copy.keep(WALLET_NODE_SYNC_MS, () => void follow().catch(() => {}));
  const served = nodeOff
    ? null
    : await serveWalletNode(
        o,
        copy,
        node,
        () => pending,
        (list) => (pending = withHeld(list)),
        (tx) => {
          if (!held.some((known) => known.id === tx.id)) held.push(tx);
          pending = withHeld(pending);
        },
        () => peerList.load().filter((url) => url !== node),
      );

  /** Builds the transfer the page asked for, checked against the copy of the chain. */
  const prepare = async (toInput: unknown, amountInput: unknown) => {
    const wallet = mine();
    const typed = text(toInput, "the recipient's address").trim();
    const to = contacts.load()[typed] ?? store.load()[typed]?.address ?? typed;
    if (!ADDRESS.test(to)) throw new Error("This is not a Brinkcoin address: it starts with BRK and has 35 characters.");
    if (!(await sync(true))) throw new Error("The network cannot be reached right now. Try again in a moment.");
    pending = await waiting();
    const fee = requiredFee(wallet.address, to);
    const spendable = getSpendable(copy.chain(), pending, wallet.address);
    const amount = /^all$/i.test(String(amountInput)) ? spendable - fee : Number(amountInput);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error(spendable <= fee ? `There is not enough in this wallet to cover the ${fee} ${COIN.symbol} fee.` : "The amount must be a whole number of BRK above zero.");
    }
    if (amount + fee > spendable) {
      throw new Error(`Not enough coins: ${amount} + ${fee} fee is more than the ${spendable} ${COIN.symbol} you can spend.`);
    }
    const tx = signTx(wallet, to, amount, fee, getNextSeq(copy.chain(), pending, wallet.address));
    // The fee is checked as if the rule already applied, so a transfer signed today stays valid tomorrow.
    const reason = checkNewTx(copy.chain(), pending, tx, Math.max(tip().index + 1, FEE_FROM_HEIGHT));
    if (reason) throw new Error(reason);
    return { tx, to, amount, fee, label: label(to) === to ? to : `${label(to)} — ${to}` };
  };

  const routes: Record<string, (body: any) => Promise<unknown> | unknown> = {
    "GET /api/state": () => {
      const wallet = mine();
      const chain = copy.chain();
      const entries = txHistory(chain, pending, wallet.address);
      const said = news;
      news = "";
      return {
        name,
        address: wallet.address,
        balance: getBalance(chain, wallet.address),
        spendable: getSpendable(chain, pending, wallet.address),
        height: tip().index,
        synced: copy.isSynced(),
        fee: TX_FEE,
        news: said,
        network,
        node: served && {
          port: served.port,
          local: `http://127.0.0.1:${served.port}`,
          lan: served.lan(),
          answered: served.answered(),
          upstream: node,
          kept: served.kept(),
          held: held.length,
          writer: copy.isWriter(),
          peers: copy.peers(),
          saved: peerList.load(),
        },
        contacts: contacts.load(),
        wallets: Object.values(store.load()).map((w) => ({ name: w.name, address: w.address, balance: getBalance(chain, w.address) })),
        // When the latest block was mined, for the "next block" timer of the window.
        lastTime: tip().timestamp,
        blockMs: TARGET_BLOCK_MS,
        totals: entries.reduce(
          (sum, e) => {
            if (e.blockIndex === null) return sum;
            if (e.direction === "out") sum.sent += e.tx.amount + e.tx.fee;
            else if (e.tx.from === null) {
              sum.mined += e.tx.amount;
              sum.blocks++;
            } else sum.received += e.tx.amount;
            return sum;
          },
          { mined: 0, blocks: 0, received: 0, sent: 0 },
        ),
        historyTotal: entries.length,
        history: entries.slice(0, 200).map((e) => ({
          id: e.tx.id,
          direction: e.direction,
          amount: e.tx.amount,
          fee: e.direction === "out" ? e.tx.fee : 0,
          other: e.direction === "in" ? (e.tx.from === null ? "mining reward" : label(e.tx.from)) : label(e.tx.to),
          mined: e.direction === "in" && e.tx.from === null,
          block: e.blockIndex,
          confirmations: e.blockIndex === null ? 0 : tip().index - e.blockIndex + 1,
        })),
      };
    },
    "POST /api/quote": async (body) => {
      const { to, amount, fee, label: shown } = await prepare(body?.to, body?.amount);
      return { to, amount, fee, label: shown };
    },
    "POST /api/send": async (body) => {
      const { tx, amount, fee } = await prepare(body?.to, body?.amount);
      try {
        await request(`${node}/tx`, tx);
      } catch (error) {
        // The main node went away: this node keeps the transfer and hands it over later.
        if (!served || !(error instanceof Unreachable)) throw error;
        if (!held.some((known) => known.id === tx.id)) held.push(tx);
      }
      pending = withHeld(await waiting());
      return { id: tx.id, amount, fee };
    },
    "POST /api/peers": async (body) => {
      const url = trimUrl(text(body?.url, "the address of a node").trim());
      if (body?.remove === true) peerList.save(peerList.load().filter((known) => known !== url));
      else {
        if (!/^https?:\/\/[^\s/]+(\/\S*)?$/.test(url)) throw new Error("A node address starts with http:// or https://, like http://192.168.1.20:8333");
        if (url === node) throw new Error("This wallet already follows that node.");
        if (served && [`http://127.0.0.1:${served.port}`, `http://localhost:${served.port}`, served.lan()].includes(url)) throw new Error("That is this node's own address.");
        const list = peerList.load();
        if (list.includes(url)) throw new Error("That node is already in the list.");
        if (list.length >= MAX_PEERS) throw new Error(`A node keeps up to ${MAX_PEERS} other nodes.`);
        const info = await request(`${url}/info`, undefined, 8000).catch(() => null);
        if (info?.coin?.symbol !== COIN.symbol || !isInt(info?.height)) throw new Error("No Brinkcoin node answers at that address. Check that it is open and that the address ends with its port.");
        peerList.save([...list, url]);
      }
      void sync(true);
      return { ok: true };
    },
    "GET /api/node/check": async () => {
      if (!served) return { checks: [{ ok: false, text: "The node is off." }] };
      const checks: { ok: boolean; text: string }[] = [];
      const own = await request(`http://127.0.0.1:${served.port}/info`, undefined, 5000).catch(() => null);
      checks.push(own?.height === tip().index ? { ok: true, text: `The node answers on port ${served.port} with block ${tip().index}.` } : { ok: false, text: `The node does not answer on port ${served.port}.` });
      checks.push(copy.isWriter() ? { ok: true, text: "This program is the one keeping the chain copy on this computer." } : { ok: false, text: "Another Brinkcoin program is writing the chain copy; this node can read it but cannot add blocks by itself." });
      await sync(true);
      const main = await request(`${node}/info`, undefined, 10_000).catch(() => null);
      if (!isInt(main?.height)) checks.push({ ok: false, text: `The main node (${node}) cannot be reached. This node keeps working with the copy it has.` });
      else if (copy.chain()[main.height]?.hash !== main.lastHash) checks.push({ ok: false, text: `This node and the main node do not hold the same block ${main.height}.` });
      else if (tip().index > main.height) checks.push({ ok: true, text: `This node is ${tip().index - main.height} block(s) ahead of the main node and is handing them over.` });
      else checks.push({ ok: true, text: `Same latest block as the main node: ${main.height}.` });
      const lan = served.lan();
      if (lan) {
        const reached = await request(`${lan}/info`, undefined, 5000).catch(() => null);
        checks.push(isInt(reached?.height) ? { ok: true, text: `The network address ${lan} answers from this computer. From another computer, the firewall must also allow port ${served.port}.` } : { ok: false, text: `The network address ${lan} does not answer.` });
      }
      for (const peer of copy.peers().filter((note) => !note.main)) {
        checks.push({ ok: peer.state === "in sync" || peer.state === "behind", text: `${peer.url}: ${peer.state}${peer.height === null ? "" : `, block ${peer.height}`}${peer.note ? ` (${peer.note})` : ""}.` });
      }
      return { checks };
    },
    "POST /api/contacts": (body) => {
      const who = text(body?.name, "a name").trim().slice(0, 40);
      const list = contacts.load();
      if (body?.address === null) delete list[who];
      else {
        const address = text(body?.address, "an address").trim();
        if (!ADDRESS.test(address)) throw new Error("This is not a Brinkcoin address.");
        list[who] = address;
      }
      contacts.save(list);
      return { ok: true };
    },
    "POST /api/wallet": (body) => {
      const wanted = text(body?.name, "a name for the wallet").trim();
      if (!WALLET_NAME.test(wanted)) throw new Error("A wallet name uses letters, numbers, - and _ only.");
      const wallets = store.load();
      if (!wallets[wanted]) {
        const secret = typeof body?.secret === "string" ? body.secret.trim() : "";
        const created = secret ? importWallet(wanted, secret) : createWallet(wanted);
        if (!created) throw new Error("This secret key is not valid.");
        wallets[wanted] = created;
        store.save(wallets);
      }
      name = wanted;
      seenBalance = getBalance(copy.chain(), mine().address);
      news = "";
      return { name, address: mine().address };
    },
    "POST /api/secret": () => ({ secretKey: mine().secretKey }),
    "POST /api/backup": () => {
      const file = join(dir, `wallets-backup-${stamp()}.json`);
      writeFileSync(file, JSON.stringify(store.load(), null, 2), { mode: 0o600 });
      return { file: resolvePath(file) };
    },
    "POST /api/export": () => {
      const entries = txHistory(copy.chain(), pending, mine().address);
      const rows = entries.map((e) => {
        const other = e.direction === "in" ? (e.tx.from ?? "mining reward") : e.tx.to;
        return [e.blockIndex ?? "waiting", e.direction === "in" ? "received" : "sent", e.tx.amount, e.tx.fee, other, e.tx.id].join(",");
      });
      const file = join(dir, `activity-${name}-${stamp()}.csv`);
      writeFileSync(file, ["block,direction,amount,fee,other party,transfer number", ...rows].join("\n") + "\n");
      return { file: resolvePath(file), lines: entries.length };
    },
    "GET /api/ai/info": () => aiInfo(node, mine().address),
    "POST /api/ai/topup": async (body) => {
      const amount = Number(body?.amount);
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("The amount must be a whole number of BRK above zero.");
      const info = await aiInfo(node, mine().address);
      const { tx } = await prepare(info.payTo, amount);
      await request(`${node}/tx`, tx);
      pending = await waiting();
      return { ok: true };
    },
    "POST /api/ai/ask": async (body) => {
      const question = text(body?.question, "a question").trim();
      const via: AiVia = body?.via === "miners" ? "miners" : "site";
      const history: AiTurn[] = Array.isArray(body?.history)
        ? body.history.filter((t: any) => (t?.role === "user" || t?.role === "assistant") && typeof t?.text === "string")
        : [];
      const signed = signAiRequest(mine(), question, Date.now(), via, trimHistory(history));
      return via === "miners" ? askAiMiners(node, signed) : streamAiAnswer(node, signed, () => {});
    },
    "POST /api/quit": () => {
      setTimeout(() => process.exit(0), 200);
      return { ok: true };
    },
  };

  const key = randomBytes(16).toString("hex");
  const firstPort = Number(flag(o, "port", "8480"));
  const listen = (port: number): Promise<number> =>
    new Promise((resolve, reject) => {
      const server = createServer(async (req, res) => {
        const send = (status: number, data: unknown) => {
          res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          res.end(JSON.stringify(data));
        };
        try {
          // Only this computer's own browser, on the address the program opened, is answered.
          if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? "")) return send(403, { error: "refused" });
          const url = new URL(req.url ?? "/", "http://127.0.0.1");
          if (req.method === "GET" && url.pathname === "/") {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
            return res.end(WALLET_PAGE);
          }
          const handler = routes[`${req.method} ${url.pathname}`];
          if (!handler) return send(404, { error: "unknown address" });
          if (req.headers["x-brk-key"] !== key) return send(403, { error: "This page was not opened by the wallet program. Close it and use the address the program shows." });
          const body = req.method === "POST" ? await readBody(req) : null;
          send(200, await handler(body));
        } catch (error) {
          send(400, { error: error instanceof Error ? error.message : "error" });
        }
      });
      server.once("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE" && port < firstPort + 20) resolve(listen(port + 1));
        else reject(new Error(error.code === "EADDRINUSE" ? "no free port for the wallet window." : error.message));
      });
      server.listen(port, "127.0.0.1", () => resolve(port));
    });
  const port = await listen(firstPort);
  const address = `http://127.0.0.1:${port}/?k=${key}`;

  console.log("");
  console.log("==============================================");
  console.log(`  BRINKCOIN WALLET (${COIN.symbol})`);
  console.log("==============================================");
  console.log(`  Wallet: ${name} · ${seenBalance} ${COIN.symbol} · block ${tip().index}`);
  if (served) console.log(`  Node: on, port ${served.port} (other Brinkcoin programs can use http://127.0.0.1:${served.port})`);
  else console.log("  Node: off");
  console.log("");
  if (flag(o, "no-open", "") !== "true") openBrowser(address);
  console.log("  The wallet opens in your browser. If it does not, copy this address into it:");
  console.log(`  ${address}`);
  console.log("");
  console.log("  Keep this window open while you use the wallet. Close it to quit.");
  console.log("  (Start the program with --text for the old text menu.)");
  await new Promise<never>(() => {});
}

// ---------- connection for exchanges: answers the usual Bitcoin-style wallet commands ----------

/**
 * Lets an exchange or a shop plug Brinkcoin in the way it plugs in any coin: it sends JSON-RPC
 * commands (getnewaddress, listsinceblock, sendtoaddress...) to this program, which keeps its own
 * verified copy of the chain. Deposit addresses and their keys stay on this computer.
 */
async function runRpc(o: Options) {
  const dir = flag(o, "data", "brinkcoin-data");
  const node = trimUrl(flag(o, "node", DEFAULT_NODE));
  const port = Number(flag(o, "port", "8332"));
  const bind = flag(o, "bind", "127.0.0.1");
  const store = walletStore(dir);
  const copy = openChainCopy(dir, node, true);

  const secretFile = join(dir, "rpc.json");
  let user = flag(o, "rpcuser", "");
  let password = flag(o, "rpcpassword", "");
  if (!user || !password) {
    if (existsSync(secretFile)) ({ user, password } = JSON.parse(readFileSync(secretFile, "utf8")));
    else {
      user = "brinkcoin";
      password = createWallet("x").secretKey.slice(0, 40);
      writeFileSync(secretFile, JSON.stringify({ user, password }, null, 2), { mode: 0o600 });
    }
  }
  const expected = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

  await copy.sync(true);
  copy.keep(SYNC_EVERY_MS);

  class RpcError extends Error {
    constructor(readonly code: number, message: string) {
      super(message);
    }
  }
  const confirmations = (blockIndex: number | null) => (blockIndex === null ? 0 : copy.tip().index - blockIndex + 1);
  const owned = () => new Map(Object.entries(store.load()).map(([name, w]) => [w.address, name] as const));
  const blockView = (block: Block) => ({
    hash: block.hash,
    height: block.index,
    confirmations: confirmations(block.index),
    time: Math.floor(block.timestamp / 1000),
    previousblockhash: block.prevHash,
    difficulty: block.difficulty,
    nonce: block.nonce,
    miner: block.miner,
    tx: block.txs.map((tx) => tx.id),
  });
  /** One line per movement that touches an address of this wallet, oldest first. */
  const movements = async (fromHeight = 0) => {
    const mine = owned();
    const lines: Record<string, unknown>[] = [];
    const add = (tx: Tx, block: Block | null) => {
      const common = {
        txid: tx.id,
        amount: tx.amount,
        confirmations: confirmations(block?.index ?? null),
        ...(block ? { blockhash: block.hash, blockheight: block.index, blocktime: Math.floor(block.timestamp / 1000), time: Math.floor(block.timestamp / 1000) } : {}),
      };
      if (mine.has(tx.to)) lines.push({ ...common, category: tx.from === null ? "generate" : "receive", address: tx.to, label: mine.get(tx.to) });
      if (tx.from !== null && mine.has(tx.from)) lines.push({ ...common, category: "send", address: tx.to, amount: -tx.amount, fee: -tx.fee, label: mine.get(tx.from) });
    };
    for (const block of copy.chain()) if (block.index >= fromHeight) for (const tx of block.txs) add(tx, block);
    for (const tx of await copy.waiting()) add(tx, null);
    return lines;
  };
  const text = (value: unknown, what: string): string => {
    if (typeof value !== "string" || !value) throw new RpcError(-8, `${what} must be given as text`);
    return value;
  };

  const methods: Record<string, (params: unknown[]) => Promise<unknown> | unknown> = {
    getblockcount: () => copy.tip().index,
    getbestblockhash: () => copy.tip().hash,
    getblockchaininfo: () => ({
      chain: "main",
      coin: COIN.symbol,
      blocks: copy.tip().index,
      bestblockhash: copy.tip().hash,
      difficulty: nextDifficulty(copy.chain()),
      synced: copy.isSynced(),
    }),
    getblockhash: ([height]) => copy.chain()[Number(height)]?.hash ?? Promise.reject(new RpcError(-8, "Block height out of range")),
    getblock: ([hash]) => {
      const block = copy.chain().find((b) => b.hash === hash);
      if (!block) throw new RpcError(-5, "Block not found");
      return blockView(block);
    },
    validateaddress: ([address]) => ({
      isvalid: typeof address === "string" && ADDRESS.test(address),
      address,
      ismine: typeof address === "string" && owned().has(address),
    }),
    getnewaddress: ([label]) => {
      const wallets = store.load();
      let name = typeof label === "string" && label ? label : "";
      if (!name || wallets[name]) {
        let n = Object.keys(wallets).length + 1;
        while (wallets[`${name || "deposit"}-${n}`]) n++;
        name = `${name || "deposit"}-${n}`;
      }
      const wallet = createWallet(name);
      wallets[name] = wallet;
      store.save(wallets);
      return wallet.address;
    },
    getbalance: async () => {
      const pending = await copy.waiting();
      let total = 0;
      for (const address of owned().keys()) total += getSpendable(copy.chain(), pending, address);
      return total;
    },
    getreceivedbyaddress: ([address, minconf]) => {
      const wanted = text(address, "The address");
      const need = Number(minconf ?? 1);
      let total = 0;
      for (const block of copy.chain()) {
        if (confirmations(block.index) < need) continue;
        for (const tx of block.txs) if (tx.to === wanted) total += tx.amount;
      }
      return total;
    },
    listtransactions: async ([, count, skip]) => {
      const all = await movements();
      const end = all.length - Number(skip ?? 0);
      return all.slice(Math.max(0, end - Number(count ?? 10)), Math.max(0, end));
    },
    listsinceblock: async ([hash, targetConfirmations]) => {
      const from = typeof hash === "string" && hash ? copy.chain().find((b) => b.hash === hash) : undefined;
      if (typeof hash === "string" && hash && !from) throw new RpcError(-5, "Block not found");
      const depth = Math.max(1, Number(targetConfirmations ?? 1));
      const last = copy.chain()[Math.max(0, copy.tip().index - depth + 1)] ?? copy.tip();
      return { transactions: await movements(from ? from.index + 1 : 0), lastblock: last.hash };
    },
    gettransaction: async ([txid]) => {
      const id = text(txid, "The transfer number");
      for (const block of copy.chain()) {
        const tx = block.txs.find((t) => t.id === id);
        if (tx) {
          return { txid: id, amount: tx.amount, fee: tx.fee, from: tx.from, to: tx.to, confirmations: confirmations(block.index), blockhash: block.hash, blockheight: block.index, time: Math.floor(block.timestamp / 1000) };
        }
      }
      const tx = (await copy.waiting()).find((t) => t.id === id);
      if (!tx) throw new RpcError(-5, "Invalid or non-wallet transaction id");
      return { txid: id, amount: tx.amount, fee: tx.fee, from: tx.from, to: tx.to, confirmations: 0 };
    },
    sendtoaddress: async ([address, amount]) => {
      const to = text(address, "The address");
      if (!ADDRESS.test(to)) throw new RpcError(-5, "Invalid Brinkcoin address");
      const value = Number(amount);
      if (!Number.isSafeInteger(value) || value <= 0) throw new RpcError(-3, "Amount must be a whole number of BRK above zero");
      if (!(await copy.sync(true))) throw new RpcError(-9, "The Brinkcoin node cannot be reached");
      const pending = await copy.waiting();
      // Brinkcoin has one balance per address: the payment leaves from the fullest one that covers it.
      const source = Object.values(store.load())
        .map((wallet) => ({ wallet, spendable: getSpendable(copy.chain(), pending, wallet.address) }))
        .filter((s) => s.wallet.address !== to && s.spendable >= value + requiredFee(s.wallet.address, to))
        .sort((a, b) => b.spendable - a.spendable)[0];
      if (!source) throw new RpcError(-6, `Insufficient funds: no single address holds this amount plus the ${TX_FEE} BRK fee`);
      const tx = signTx(source.wallet, to, value, requiredFee(source.wallet.address, to), getNextSeq(copy.chain(), pending, source.wallet.address));
      const reason = checkNewTx(copy.chain(), pending, tx);
      if (reason) throw new RpcError(-26, reason);
      await request(`${node}/tx`, tx);
      return tx.id;
    },
  };
  methods["help"] = () => Object.keys(methods).sort().join("\n");

  const server = createServer(async (req, res) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.headers.authorization !== expected) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="brinkcoin"' });
      return res.end();
    }
    if (req.method !== "POST") return send(405, { result: null, error: { code: -32600, message: "POST only" }, id: null });
    let id: unknown = null;
    try {
      const body = (await readBody(req)) as { id?: unknown; method?: unknown; params?: unknown } | null;
      id = body?.id ?? null;
      const method = typeof body?.method === "string" ? methods[body.method] : undefined;
      if (!method) return send(404, { result: null, error: { code: -32601, message: "Method not found" }, id });
      const result = await method(Array.isArray(body?.params) ? body.params : []);
      send(200, { result, error: null, id });
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -1;
      send(500, { result: null, error: { code, message: error instanceof Error ? error.message : "error" }, id });
    }
  });
  server.on("error", (error: NodeJS.ErrnoException) =>
    fail(error.code === "EADDRINUSE" ? `port ${port} is already in use.` : error.message),
  );
  server.listen(port, bind, () => {
    log(`Exchange connection (JSON-RPC) listening on http://${bind}:${port}`);
    log(`User: ${user}   Password: ${existsSync(secretFile) ? `kept in ${secretFile}` : "the one you gave"}`);
    log(`Following ${node} · ${copy.tip().index} blocks verified`);
  });
}

/** Shows why the program stops and waits for a key, so a window opened by a double-click stays readable. */
let closing = false;
function closeAfterKey(error: unknown) {
  if (closing) return;
  closing = true;
  console.error(`\nError: ${error instanceof Error ? error.message : String(error)}`);
  if (!inMenu || !process.stdin.isTTY) process.exit(1);
  ask("Press Enter to close...").then(
    () => process.exit(1),
    () => process.exit(1),
  );
}

function main() {
  process.on("uncaughtException", closeAfterKey);
  process.on("unhandledRejection", closeAfterKey);
  void start().catch(closeAfterKey);
}

async function start() {
  const argv = process.argv.slice(2);
  // Options may come without a command: the menu then opens with them.
  const explicitCommand = argv[0]?.startsWith("--") ? undefined : argv[0];
  const o = parseArgs(explicitCommand === undefined ? argv : argv.slice(1));
  const command = explicitCommand ?? (o.flags["algorithm"] ? "mine" : undefined);
  if (command === "mine") minerIdentity(o.flags);
  const chosenNode = o.flags["node"]?.at(-1);
  if (chosenNode && chosenNode !== "true") DEFAULT_NODE = trimUrl(chosenNode);
  const usesOnlineNode =
    ["wallet", "mine", "benchmark", "pool", "wallet-app", "rpc", "ai", "lend"].includes(command ?? "") || (command === undefined && process.stdin.isTTY);
  if (usesOnlineNode && !o.flags["node"]) await findOnlineNode();
  if (command === "wallet-app") {
    // A window when a browser can show it; the text menu on request.
    if (o.flags["text"]) await runWalletApp(o);
    else await runWalletWindow(o);
    process.exit(0);
  }
  if (command === undefined && process.stdin.isTTY) {
    await runMenu();
    process.exit(0);
  }
  if (command === "node") runNode(o);
  else if (command === "stratum") {
    const pool = trimUrl(flag(o, "pool", `${DEFAULT_NODE}/pool`));
    const keyPath = o.flags["tls-key"]?.at(-1), certPath = o.flags["tls-cert"]?.at(-1);
    if (!!keyPath !== !!certPath) throw new Error("TLS needs both --tls-key and --tls-cert.");
    const port = Number(flag(o, "port", "3333"));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Stratum port.");
    await startStratumServer({ port, host: flag(o, "bind", "127.0.0.1"), pool: (path, body) => request(pool + path, body),
      ...(keyPath && certPath ? { tls: { key: readFileSync(keyPath, "utf8"), cert: readFileSync(certPath, "utf8") } } : {}) });
    console.log(`BrinkHash Stratum on ${flag(o, "bind", "127.0.0.1")}:${port}. Pool: ${pool}`);
    console.log("Only BrinkHash-adapted miners work. Public access needs firewall configuration and a trusted TLS certificate.");
  }
  else if (command === "wallet") runWallet(o).catch((error: Error) => fail(error.message));
  else if (command === "mine") runMiner(o).catch((error: Error) => fail(error.message));
  else if (command === "benchmark") {
    await runBenchmark(o).catch((error: Error) => fail(error.message));
    process.exit(0);
  }
  else if (command === "pool") runPool(o);
  else if (command === "rpc") runRpc(o).catch((error: Error) => fail(error.message));
  else if (command === "ai") runAi(o).catch((error: Error) => fail(error.message));
  else if (command === "lend") runLend(o).catch((error: Error) => fail(error.message));
  else console.log(HELP);
}

if (isMainThread) main();
else workerLoop();
