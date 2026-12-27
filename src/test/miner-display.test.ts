import { describe, expect, it } from "vitest";
import { minerIdentity, minerStatisticsRows, minerDuration, minerRate } from "../../programs/miner-display";

describe("SRBMiner-style Brinkcoin options", () => {
  it("accepts the selected algorithm, HTTP pool and worker without changing the wallet", () => {
    expect(minerIdentity({ algorithm: ["brinkhash"], pool: ["https://mybrinkcoin.com/api/public/pool"], worker: ["gpu-1"] }))
      .toEqual({ algorithm: "brinkhash", worker: "gpu-1" });
    expect(minerIdentity({ pool: ["true"] }).algorithm).toBe("brinkhash");
  });
  it("rejects unsupported algorithms and unsafe worker labels", () => {
    expect(() => minerIdentity({ algorithm: ["sha256"] })).toThrow("brinkhash");
    expect(() => minerIdentity({ worker: ["rig\nforged"] })).toThrow("--worker");
    expect(() => minerIdentity({ worker: ["a".repeat(33)] })).toThrow("--worker");
  });
  it("rejects non-HTTP pools and credential-bearing URLs", () => {
    for (const pool of ["invalid", "ftp://example.com", "https://user:pass@example.com", "https://example.com/?secret=1"]) {
      expect(() => minerIdentity({ pool: [pool] })).toThrow("--pool");
    }
  });
});

describe("device statistics", () => {
  it("separates accepted share counts from weighted work and computes refusals from counts", () => {
    const rows = Object.fromEntries(minerStatisticsRows({ device: "AMD test", worker: "rig-1", rate: 2e6,
      hashes: 60e6, elapsedMs: 60000, accepted: 3, rejected: 1, weight: 128, blocks: 1, pooled: true, failed: 2 }));
    expect(rows["Accepted A"]).toBe("3");
    expect(rows["Rejected R"]).toBe("1");
    expect(rows["Share weight"]).toBe("128");
    expect(rows["Reject rate"]).toBe("25.00%");
    expect(rows["No reply"]).toBe("2");
    expect(rows["Session avg"]).toBe("1.00 MH/s");
    expect(rows["Current speed"]).toBe("2.00 MH/s");
    expect(rows["Session time"]).toBe("00:01:00");
  });
  it("shows solo block counts instead of pool shares", () => {
    const rows = Object.fromEntries(minerStatisticsRows({ device: "Nvidia test", worker: "rig-1", rate: 0,
      hashes: 0, elapsedMs: 0, accepted: 0, rejected: 2, weight: 0, blocks: 4, pooled: false }));
    expect(rows["Blocks"]).toBe("4");
    expect(rows["Refused blocks"]).toBe("2");
    expect(rows["Share weight"]).toBeUndefined();
  });
  it("keeps real speed units and long session durations", () => {
    expect(minerRate(2e9)).toBe("2.00 GH/s");
    expect(minerRate(50)).toBe("50 H/s");
    expect(minerDuration(90061000)).toBe("25:01:01");
  });
});