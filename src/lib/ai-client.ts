// Talks to Brink AI from a page or a program: sends a signed question and reads the answer
// as it is written, or waits for a miner's card to answer.
import type { AiJobState, AiRequest } from "./ai";

export type AiAnswer = { answer: string; cost: number; credit: number; model?: string };

async function refused(res: Response): Promise<never> {
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  throw new Error(data?.error ?? `Brink AI answered ${res.status}.`);
}

const post = (url: string, body: unknown, signal?: AbortSignal) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });

/** The site's model: the answer arrives piece by piece. */
export async function streamAiAnswer(base: string, request: AiRequest, onDelta: (text: string) => void): Promise<AiAnswer> {
  const res = await post(`${base}/ai/stream`, request);
  if (!res.ok || !res.body) return refused(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let answer = "";
  let end: { cost: number; credit: number } | null = null;
  const take = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as { delta?: string; error?: string; done?: boolean; cost?: number; credit?: number };
    if (event.error) throw new Error(event.error);
    if (event.delta) {
      answer += event.delta;
      onDelta(event.delta);
    }
    if (event.done) end = { cost: event.cost ?? 0, credit: event.credit ?? 0 };
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut = buffer.indexOf("\n");
    while (cut >= 0) {
      take(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 1);
      cut = buffer.indexOf("\n");
    }
  }
  take(buffer);
  const finished = end as { cost: number; credit: number } | null;
  if (!finished) throw new Error("The answer was cut off. Nothing was charged if no answer came.");
  return { answer: answer.trim(), ...finished };
}

/** A miner's card: the question waits until one of them answers, or is refunded. */
export async function askAiMiners(
  base: string,
  request: AiRequest,
  options: { pollMs?: number; signal?: AbortSignal } = {},
): Promise<AiAnswer> {
  const res = await post(`${base}/ai/ask`, request, options.signal);
  if (!res.ok) return refused(res);
  const { job } = (await res.json()) as { job: string };
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 2500));
    const poll = await fetch(`${base}/ai/job?id=${job}`, options.signal ? { signal: options.signal } : {});
    if (!poll.ok) return refused(poll);
    const state = (await poll.json()) as AiJobState;
    if (state.status === "done") return { answer: state.answer, cost: state.cost, credit: state.credit, model: state.model };
    if (state.status === "expired") throw new Error("No miner's card answered in time. Nothing was charged.");
  }
}
