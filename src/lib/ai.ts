// Brink AI: an assistant paid in BRK. These rules are shared by the site and the programs.
// A wallet's AI credit is what it sent to the AI address, minus what its answers cost; a request
// is signed with the wallet's key, so only its owner can spend the credit.
// Answers come either from the site's model or from a miner who lends a graphics card.
import { type Wallet, signText, verifyText } from "./chain";

/** What one answer from the site's model costs, in BRK. */
export const AI_PRICE = 10;
/** What one answer from a miner's graphics card costs, in BRK. */
export const AI_MINER_PRICE = 5;
/** What the miner who gave that answer earns, in BRK. The rest stays with the AI wallet. */
export const AI_MINER_PAY = 4;
/** A miner is paid on the blockchain once this much is owed. */
export const AI_PAYOUT_MIN = 20;
/** A question no miner answered within this time is refunded. */
export const AI_JOB_WAIT_MS = 3 * 60_000;
/** A miner who took a question has this long to answer before another one may take it. */
export const AI_CLAIM_MS = 90_000;
/** A card counts as online this long after it last asked for work. */
export const AI_PROVIDER_SEEN_MS = 60_000;
export const AI_MAX_QUESTION = 2000;
export const AI_MAX_ANSWER = 20_000;
/** A signed request is accepted this long before or after its date. */
export const AI_STAMP_WINDOW_MS = 5 * 60_000;
/** Answers given per day by the site's model, all wallets together: keeps its cost bounded. */
export const AI_DAILY_ANSWERS = 300;
/** How much of the conversation goes along with a new question. */
export const AI_MAX_TURNS = 12;
export const AI_MAX_TURN_TEXT = 6000;

export type AiVia = "site" | "miners";
export type AiTurn = { role: "user" | "assistant"; text: string };
export type AiRequest = {
  address: string;
  publicKey: string;
  stamp: number;
  question: string;
  signature: string;
  via?: AiVia;
  history?: AiTurn[];
};

export const aiPrice = (via: AiVia) => (via === "miners" ? AI_MINER_PRICE : AI_PRICE);

const aiText = (address: string, stamp: number, question: string, via: AiVia) =>
  `brinkcoin-ai|${address}|${stamp}|${question}${via === "miners" ? "|miners" : ""}`;

/** The last turns of a conversation, each cut to a length the model can take. */
export function trimHistory(turns: readonly AiTurn[]): AiTurn[] {
  return turns
    .filter((turn) => turn.text.trim().length > 0)
    .slice(-AI_MAX_TURNS)
    .map((turn) => ({ role: turn.role, text: turn.text.slice(0, AI_MAX_TURN_TEXT) }));
}

export function signAiRequest(wallet: Wallet, question: string, stamp: number, via: AiVia = "site", history: readonly AiTurn[] = []): AiRequest {
  return {
    address: wallet.address,
    publicKey: wallet.publicKey,
    stamp,
    question,
    signature: signText(wallet, aiText(wallet.address, stamp, question, via)),
    ...(via === "miners" ? { via } : {}),
    ...(history.length > 0 ? { history: trimHistory(history) } : {}),
  };
}

/** Why a request is refused before anything is charged, or null when it may go on. */
export function checkAiRequest(request: AiRequest, now: number): string | null {
  const question = request.question.trim();
  if (question.length === 0) return "The question is empty.";
  if (request.question.length > AI_MAX_QUESTION) return `The question is longer than ${AI_MAX_QUESTION} characters.`;
  if (!(Math.abs(now - request.stamp) <= AI_STAMP_WINDOW_MS)) return "The request is too old: check your computer's clock.";
  if (!verifyText(request.address, request.publicKey, aiText(request.address, request.stamp, request.question, request.via ?? "site"), request.signature)) {
    return "Invalid signature.";
  }
  return null;
}

/** BRK left to spend on answers. */
export const aiCredit = (deposited: number, spent: number) => Math.max(0, deposited - spent);

// ---------- miners who lend their graphics card ----------

/** What a miner's program sends to take a question ("claim") or to hand in its answer ("result"). */
export type AiWork = {
  address: string;
  publicKey: string;
  stamp: number;
  action: "claim" | "result";
  model: string;
  job: string;
  answer: string;
  signature: string;
};

const workText = (w: Pick<AiWork, "address" | "stamp" | "action" | "model" | "job" | "answer">) =>
  `brinkcoin-ai-work|${w.address}|${w.stamp}|${w.action}|${w.model}|${w.job}|${w.answer}`;

export function signAiWork(wallet: Wallet, stamp: number, action: AiWork["action"], model: string, job = "", answer = ""): AiWork {
  const work = { address: wallet.address, publicKey: wallet.publicKey, stamp, action, model, job, answer };
  return { ...work, signature: signText(wallet, workText(work)) };
}

export function checkAiWork(work: AiWork, now: number): string | null {
  if (!(Math.abs(now - work.stamp) <= AI_STAMP_WINDOW_MS)) return "The request is too old: check your computer's clock.";
  if (work.model.trim().length === 0) return "Say which AI model your card runs.";
  if (work.action === "result") {
    if (work.job.length === 0) return "No question named.";
    if (work.answer.trim().length === 0) return "The answer is empty.";
    if (work.answer.length > AI_MAX_ANSWER) return `The answer is longer than ${AI_MAX_ANSWER} characters.`;
  }
  if (!verifyText(work.address, work.publicKey, workText(work), work.signature)) return "Invalid signature.";
  return null;
}

/** What an asker's program or page reads back while a miner works on the question. */
export type AiJobState =
  | { status: "waiting" }
  | { status: "done"; answer: string; model: string; cost: number; credit: number }
  | { status: "expired"; credit: number };
