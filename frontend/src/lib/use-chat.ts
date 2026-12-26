import { useCallback, useEffect, useRef, useState } from "react";
import type { Phase } from "@/components/answer";
import { api, request } from "./api";
import { applyEvent, readEvents } from "./chat";
import { ApiError, errorText } from "./errors";
import type { Assistant, Message } from "./types";

interface Saved {
  title: string;
  assistant: Assistant | null;
  messages: Message[];
}

/**
 * One conversation: loads it, sends questions and collects the streamed answer.
 * `onSaved` gets null when the page was left before the answer was complete.
 */
export function useChat(
  openedId: number | null,
  onSaved: (id: number | null) => void,
  newAssistant: Assistant | null = null,
) {
  // A new conversation gets its id later, which must not load it again.
  const [initialId] = useState(openedId);
  const [messages, setMessages] = useState<Message[]>([]);
  const [assistant, setAssistant] = useState(newAssistant);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [loading, setLoading] = useState(initialId !== null);
  const [error, setError] = useState<{ text: string; question?: string } | null>(null);
  const id = useRef(initialId);
  const running = useRef<AbortController | null>(null);
  const left = useRef(false);

  useEffect(() => {
    left.current = false;
    // Leaving the page stops the answer, which frees the model for others.
    const stop = () => {
      left.current = true;
      running.current?.abort();
    };
    if (initialId === null) return stop;
    const controller = new AbortController();
    api<Saved>(`/api/conversations/${initialId}`, { signal: controller.signal })
      .then((saved) => {
        setMessages(saved.messages);
        setAssistant(saved.assistant);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError({ text: errorText(e) });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      stop();
    };
  }, [initialId]);

  const send = useCallback(
    async (question: string, useDocuments: boolean) => {
      const controller = new AbortController();
      running.current = controller;
      setError(null);
      setPhase("searching");
      setMessages((m) => [...m, { role: "user", content: question }]);
      const started = performance.now();
      let answer: Message = { role: "assistant", content: "" };
      const show = (next: Message) => {
        if (controller.signal.aborted) return;
        const first = !answer.model;
        answer = next;
        setMessages((m) => [...(first ? m : m.slice(0, -1)), next]);
      };
      try {
        const response = await request("/api/chat", {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: question,
            conversation_id: id.current,
            use_documents: useDocuments,
            assistant,
          }),
        });
        const conversation = Number(response.headers.get("X-Conversation-Id"));
        show({ ...answer, model: response.headers.get("X-Model") ?? "AI" });
        for await (const event of readEvents(response.body!)) {
          if (event.status === "queued") setPhase("queued");
          if (event.token) {
            setPhase("writing");
            // From the first word on, the server keeps the conversation.
            id.current = conversation;
          }
          show(applyEvent(answer, event));
        }
        if (answer.error && !answer.content) throw new ApiError(0, answer.error);
        show({ ...answer, duration_ms: performance.now() - started });
      } catch (e) {
        const stopped = controller.signal.aborted;
        // Without an answer nothing was saved: offer to ask the question again.
        if (!answer.content) {
          setMessages((m) => m.slice(0, answer.model ? -2 : -1));
          setError({ text: stopped ? "Đã dừng trước khi có câu trả lời." : errorText(e), question });
        } else if (!stopped) {
          setError({ text: errorText(e) });
        }
      } finally {
        if (running.current === controller) {
          running.current = null;
          setPhase(null);
        }
        if (id.current) onSaved(left.current ? null : id.current);
      }
    },
    [onSaved, assistant],
  );

  const stop = useCallback(() => running.current?.abort(), []);
  return { messages, assistant, phase, loading, error, send, stop };
}
