import type { ChatEvent, Message } from "./types";

/** Splits a byte stream of Server-Sent Events, whatever the size of the network packets. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        if (block.startsWith("data: ")) yield JSON.parse(block.slice(6)) as ChatEvent;
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}

export function applyEvent(message: Message, event: ChatEvent): Message {
  const next: Message & ChatEvent = { ...message, ...event };
  delete next.token;
  delete next.status;
  delete next.done;
  return { ...next, content: message.content + (event.token ?? "") };
}

/** The passages behind an answer, or every passage found when none could be singled out. */
export function shownSources({ sources = [], cited = [] }: Message) {
  const used = sources.filter((s) => cited.includes(s.index));
  return used.length ? used : sources;
}

const NUMBER = /(\d+(?:[.,/:]\d+)*)/;

/** Marks the numbers of the answer inside a passage, so they can be compared at a glance. */
export function markNumbers(passage: string, answer: string): { text: string; marked: boolean }[] {
  const wanted = new Set(answer.match(new RegExp(NUMBER, "g")));
  return passage
    .split(NUMBER)
    .map((text, i) => ({ text, marked: i % 2 === 1 && wanted.has(text) }))
    .filter((part) => part.text);
}
