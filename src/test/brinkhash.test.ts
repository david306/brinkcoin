import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";

import { brinkHash } from "@/lib/brinkhash";
import { createGenesis, hashBlock, meetsDifficulty, mineChunk } from "@/lib/chain";

const hex = (text: string) => bytesToHex(brinkHash(utf8ToBytes(text)));

describe("BrinkHash, the coin's own proof of work", () => {
  it("always gives the same hash for the same text", () => {
    expect(hex("")).toBe("05ba9abd0d3053418a5d5ae16393240fa4a2c3df6ce8cf21d28342841d0ad6cd");
    expect(hex("Brinkcoin")).toBe("5c888154bb767fa85df5dd54c2afc4fa4c5e4d7bb5384e8775eab3fcb4a369c6");
  });

  it("is not plain SHA-256, so machines built for Bitcoin cannot mine it", () => {
    expect(hex("Brinkcoin")).not.toBe(bytesToHex(sha256(utf8ToBytes("Brinkcoin"))));
    expect(hex("Brinkcoin")).not.toBe(bytesToHex(sha256(sha256(utf8ToBytes("Brinkcoin")))));
  });

  it("is what blocks are hashed and mined with", () => {
    const genesis = createGenesis();
    expect(genesis.hash).toBe(hashBlock(genesis, 0));
    const hit = mineChunk("block|", 0, 200_000, 8);
    expect(hit).not.toBeNull();
    expect(hit!.hash).toBe(hex(`block|${hit!.nonce}`));
    expect(meetsDifficulty(hit!.hash, 8)).toBe(true);
  });
});
