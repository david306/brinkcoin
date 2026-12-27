/** Miner-only command validation. Worker is a local label, never a payout identity. */
export function minerIdentity(flags: Record<string, string[]>) {
  const algorithm = (flags["algorithm"]?.at(-1) ?? "brinkhash").toLowerCase();
  if (algorithm !== "brinkhash") throw new Error("Only --algorithm brinkhash is supported.");
  const worker = flags["worker"]?.at(-1) ?? "rig-1";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$/.test(worker)) {
    throw new Error("--worker needs 1 to 32 letters, digits, dots, underscores or hyphens.");
  }
  const pool = flags["pool"]?.at(-1);
  if (pool && pool !== "true") {
    let url: URL;
    try { url = new URL(pool); } catch { throw new Error("--pool needs an HTTP or HTTPS pool URL, or no value for the online pool."); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("--pool needs an HTTP or HTTPS pool URL without credentials, query or fragment.");
    }
  }
  return { algorithm, worker };
}

export function minerDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, "0")).join(":");
}

export function minerRate(rate: number) {
  let value = Number.isFinite(rate) ? Math.max(0, rate) : 0;
  const units = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s"];
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++; }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(2)} ${units[unit]}`;
}

export type MinerStatistics = {
  device: string; worker: string; rate: number; hashes: number; elapsedMs: number;
  accepted: number; rejected: number; weight: number; blocks: number; pooled: boolean; failed?: number;
};

/** Only counters confirmed by the pool appear as accepted/rejected; weight is separate. */
export function minerStatisticsRows(s: MinerStatistics): [string, string][] {
  const elapsed = Math.max(1, s.elapsedMs / 1000);
  const submitted = s.accepted + s.rejected;
  return [
    ["Device #0", s.device],
    ["Worker", `${s.worker} (local label)`],
    ["Algorithm", "BrinkHash"],
    ["Current speed", minerRate(s.rate)],
    ["Session avg", minerRate(s.hashes / elapsed)],
    [s.pooled ? "Accepted A" : "Blocks", String(s.pooled ? s.accepted : s.blocks)],
    [s.pooled ? "Rejected R" : "Refused blocks", String(s.rejected)],
    ["No reply", String(s.failed ?? 0)],
    ...(s.pooled ? [
      ["Reject rate", `${(submitted ? s.rejected / submitted * 100 : 0).toFixed(2)}%`] as [string, string],
      ["Share weight", String(s.weight)] as [string, string],
      ["Pool blocks", String(s.blocks)] as [string, string],
    ] : []),
    ["Session time", minerDuration(s.elapsedMs)],
  ];
}