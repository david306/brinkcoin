// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { checkStratum, startStratumBridge, startStratumServer, type StratumJob } from "../../programs/stratum";
import { mineChunk } from "@/lib/chain";

const address = "BRKd4f9d99824ca7042085796f8173b78ac";
const original: StratumJob = { id: "test-1", prefix: "BrinkHash test job", nonceBase: 0,
  nonceStart: 1_000_000_000, blockBits: 2, shareBits: 1, shareWeight: 1 };
async function until<T>(work: () => Promise<T>, valid: (v: T) => boolean): Promise<T> {
  const deadline = Date.now() + 4000;
  do {
    const v = await work(); if (valid(v)) return v;
    await new Promise((r) => setTimeout(r, 10));
  } while (Date.now() < deadline);
  throw new Error("Condition not reached");
}

describe("BrinkHash Stratum network", () => {
  it("credits overlapping shares instead of refusing the miner's concurrent requests", async () => {
    let submitted = 0;
    const server = await startStratumServer({ port: 0, pollMs: 20, pool: async (path) => {
      if (path.startsWith("/job")) return original;
      await new Promise((r) => setTimeout(r, 50)); submitted++;
      return { ok: true, block: false, weight: 1 };
    } });
    const bridge = await startStratumBridge(`stratum+tcp://127.0.0.1:${server.port}`, address);
    try {
      await until(async () => (await fetch(bridge.url + "/job")).json(), (j) => j.id === original.id);
      const answers = await Promise.all([1, 2, 3].map(async (nonce) => {
        const r = await fetch(bridge.url + "/share", { method: "POST", body: JSON.stringify({ address, jobId: original.id, nonce }) });
        return { status: r.status, body: await r.json() };
      }));
      expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
      expect(answers.every((a) => a.body.ok === true)).toBe(true);
      expect(submitted).toBe(3);
    } finally { await bridge.close(); await server.close(); }
  });
  it("subscribes, authorizes, delivers work, rejects duplicates/stale work and reconnects", async () => {
    let current = { ...original }, offline = false;
    const accepted = new Set<number>();
    let blocks = 0;
    const server = await startStratumServer({ port: 0, pollMs: 20, pool: async (path, body: any) => {
      if (offline) throw new Error("Offline");
      if (path.startsWith("/job")) {
        return new URL(path, "http://pool").searchParams.get("have") === current.id ? { same: true } : current;
      }
      if (body.address !== address || body.jobId !== current.id || accepted.has(body.nonce)) throw new Error("Duplicate or stale");
      const hit = mineChunk(current.prefix, body.nonce, 1, current.shareBits);
      if (!hit) throw new Error("Invalid proof");
      accepted.add(body.nonce);
      const block = !!mineChunk(current.prefix, body.nonce, 1, current.blockBits);
      if (block) blocks++;
      return { ok: true, block, weight: 1 };
    } });
    const bridge = await startStratumBridge(`stratum+tcp://127.0.0.1:${server.port}`, address);
    const get = async () => (await fetch(bridge.url + "/job")).json();
    const share = async (id: string, nonce: number) => {
      const r = await fetch(bridge.url + "/share", { method: "POST", body: JSON.stringify({ address, jobId: id, nonce }) });
      return { status: r.status, body: await r.json() };
    };
    try {
      expect((await until(get, (j) => j.id === original.id)).prefix).toBe(original.prefix);
      const hit = mineChunk(original.prefix, original.nonceStart, 100, 2);
      expect(hit).not.toBeNull();
      const nonce = hit?.nonce ?? -1;
      const first = await share(original.id, nonce);
      expect(first.body).toEqual({ ok: true, block: true, weight: 1 });
      expect((await share(original.id, nonce)).status).toBe(400);
      expect(blocks).toBe(1);
      current = { ...original, id: "test-2" };
      await until(get, (j) => j.id === current.id);
      expect((await share(original.id, nonce + 1)).status).toBe(400);
      offline = true;
      await until(get, (j) => !!j.error);
      offline = false;
      expect((await until(get, (j) => j.id === current.id)).id).toBe("test-2");
    } finally { await bridge.close(); await server.close(); }
  });

  it("refuses unauthorized submission and closes an oversized frame without calling the pool", async () => {
    let calls = 0;
    const server = await startStratumServer({ port: 0, pool: async () => { calls++; return original; } });
    const s = connect(server.port, "127.0.0.1");
    try {
      await new Promise<void>((r) => s.once("connect", r));
      const response = new Promise<string>((r) => s.once("data", (d) => r(String(d))));
      s.write(JSON.stringify({ id: 1, method: "mining.submit", params: [address, original.id, 1] }) + "\n");
      expect(JSON.parse(await response).error[0]).toBe(24);
      const closed = new Promise<void>((r) => s.once("close", r));
      s.write("x".repeat(20_000)); await closed;
      expect(calls).toBe(0);
    } finally { s.destroy(); await server.close(); }
  });

  it("limits connections from one address and drops a connection that never authorizes", async () => {
    const server = await startStratumServer({ port: 0, maxPerIp: 2, authorizeMs: 80, pool: async () => original });
    const open = () => new Promise<{ closed: Promise<void>; destroy(): void }>((resolve) => {
      const s = connect(server.port, "127.0.0.1"); s.on("error", () => {});
      const closed = new Promise<void>((r) => s.once("close", () => r()));
      s.once("connect", () => resolve({ closed, destroy: () => s.destroy() }));
    });
    const first = await open(), second = await open(), third = await open();
    try {
      await third.closed;
      expect(server.stats().turnedAway).toBe(1);
      expect(server.stats().connections).toBe(2);
      await Promise.all([first.closed, second.closed]);
      const after = await until(async () => server.stats(), (v) => v.connections === 0);
      expect(after.addresses).toBe(0);
    } finally { first.destroy(); second.destroy(); third.destroy(); await server.close(); }
  });

  it("checks an encrypted server like a miner and picks up a renewed certificate", async () => {
    const dir = mkdtempSync(join(tmpdir(), "brk-stratum-"));
    const make = (name: string) => {
      execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
        "-addext", "subjectAltName=DNS:localhost", "-keyout", join(dir, `${name}.key`), "-out", join(dir, `${name}.crt`)], { stdio: "ignore" });
      return { key: readFileSync(join(dir, `${name}.key`), "utf8"), cert: readFileSync(join(dir, `${name}.crt`), "utf8") };
    };
    const one = make("one"), two = make("two");
    const server = await startStratumServer({ port: 0, pollMs: 20, tls: one, pool: async () => original });
    const target = `localhost:${server.port}`;
    try {
      expect(await checkStratum(target, undefined, one.cert)).toEqual({ secure: true, job: null });
      expect((await checkStratum(target, address, one.cert)).job?.id).toBe(original.id);
      await expect(checkStratum(target, address)).rejects.toThrow();
      server.reloadTls(two);
      await expect(checkStratum(target, address, one.cert)).rejects.toThrow();
      expect((await checkStratum(target, address, two.cert)).secure).toBe(true);
    } finally { await server.close(); }
  });
});
