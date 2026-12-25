import { describe, expect, it } from "vitest";

import { AI_MAX_QUESTION, AI_PRICE, AI_STAMP_WINDOW_MS, aiCredit, checkAiRequest, signAiRequest } from "@/lib/ai";
import { createWallet } from "@/lib/chain";

describe("Brink AI, the assistant paid in BRK", () => {
  const wallet = createWallet("asker");
  const now = 1_800_000_000_000;

  it("accepts a question signed by the wallet that pays", () => {
    expect(checkAiRequest(signAiRequest(wallet, "What is a block?", now), now)).toBeNull();
  });

  it("refuses a request whose question, address or key was changed after signing", () => {
    const signed = signAiRequest(wallet, "What is a block?", now);
    const other = createWallet("thief");
    expect(checkAiRequest({ ...signed, question: "Something else" }, now)).toBe("Invalid signature.");
    expect(checkAiRequest({ ...signed, address: other.address }, now)).toBe("Invalid signature.");
    expect(checkAiRequest({ ...signed, publicKey: other.publicKey }, now)).toBe("Invalid signature.");
  });

  it("refuses an old request, an empty question and one that is too long", () => {
    expect(checkAiRequest(signAiRequest(wallet, "Hi", now), now + AI_STAMP_WINDOW_MS + 1)).toMatch(/too old/);
    expect(checkAiRequest(signAiRequest(wallet, "   ", now), now)).toBe("The question is empty.");
    expect(checkAiRequest(signAiRequest(wallet, "x".repeat(AI_MAX_QUESTION + 1), now), now)).toMatch(/longer/);
  });

  it("counts credit as what was sent minus what the answers cost, 10 BRK each", () => {
    expect(AI_PRICE).toBe(10);
    expect(aiCredit(100, 3 * AI_PRICE)).toBe(70);
    expect(aiCredit(20, 30)).toBe(0);
  });
});

import { AI_MAX_TURNS, AI_MAX_TURN_TEXT, AI_MINER_PAY, AI_MINER_PRICE, aiPrice, checkAiWork, signAiWork, trimHistory } from "@/lib/ai";

describe("Brink AI answered by miners' graphics cards", () => {
  const asker = createWallet("asker");
  const miner = createWallet("miner");
  const now = 1_800_000_000_000;

  it("charges 5 BRK for a miner's answer and pays the miner 4 of them", () => {
    expect(AI_MINER_PRICE).toBe(5);
    expect(AI_MINER_PAY).toBe(4);
    expect(aiPrice("miners")).toBe(5);
    expect(aiPrice("site")).toBe(AI_PRICE);
  });

  it("refuses a request signed for the site's price and replayed at the miners' price, and the reverse", () => {
    const forSite = signAiRequest(asker, "Hello", now);
    const forMiners = signAiRequest(asker, "Hello", now, "miners");
    expect(checkAiRequest(forMiners, now)).toBeNull();
    expect(checkAiRequest({ ...forSite, via: "miners" }, now)).toBe("Invalid signature.");
    const { via: _dropped, ...asSite } = forMiners;
    expect(checkAiRequest(asSite, now)).toBe("Invalid signature.");
  });

  it("accepts an answer signed by the miner and refuses one changed afterwards or signed by someone else", () => {
    const result = signAiWork(miner, now, "result", "llama3.2", "job-1", "Because of proof of work.");
    expect(checkAiWork(result, now)).toBeNull();
    expect(checkAiWork({ ...result, answer: "Something else" }, now)).toBe("Invalid signature.");
    expect(checkAiWork({ ...result, job: "job-2" }, now)).toBe("Invalid signature.");
    expect(checkAiWork({ ...result, address: asker.address }, now)).toBe("Invalid signature.");
  });

  it("refuses an empty answer, an old request and a card that names no model", () => {
    expect(checkAiWork(signAiWork(miner, now, "result", "llama3.2", "job-1", "  "), now)).toBe("The answer is empty.");
    expect(checkAiWork(signAiWork(miner, now, "claim", "llama3.2"), now + AI_STAMP_WINDOW_MS + 1)).toMatch(/too old/);
    expect(checkAiWork(signAiWork(miner, now, "claim", " "), now)).toMatch(/model/);
  });

  it("keeps only the last turns of a conversation, each cut to size", () => {
    const turns = Array.from({ length: AI_MAX_TURNS + 5 }, (_, i) => ({ role: "user" as const, text: `turn ${i}` }));
    const kept = trimHistory([...turns, { role: "assistant", text: "x".repeat(AI_MAX_TURN_TEXT + 50) }]);
    expect(kept).toHaveLength(AI_MAX_TURNS);
    expect(kept.at(-1)?.text).toHaveLength(AI_MAX_TURN_TEXT);
    expect(kept[0]?.text).toBe("turn 6");
  });
});
