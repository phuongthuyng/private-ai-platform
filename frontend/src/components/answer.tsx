"use client";

import { Check, Copy, FileText, Lock, Search, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { readSteps, shownSources } from "@/lib/chat";
import { messageFor } from "@/lib/errors";
import { number } from "@/lib/format";
import type { Me, Message } from "@/lib/types";
import { Badge, IconButton, Notice } from "./ui";

export type Phase = "searching" | "queued" | "writing";

const PHASES: Record<Phase, string> = {
  searching: "Đang tìm và đọc…",
  queued: "Đang chờ tới lượt…",
  writing: "Đang viết câu trả lời…",
};

const SLOW_MS = 12_000;

/** The model leaves memory when nobody uses it, and takes long to load again without a GPU. */
function SlowStart() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return slow && <span>Model đang được nạp lại, câu hỏi đầu tiên có thể mất 1 đến 2 phút.</span>;
}

export function Answer({
  message,
  phase,
  me,
  asSteps,
  onOpenSources,
  children,
}: {
  message: Message;
  phase: Phase | null;
  me: Me;
  /** Shows numbered instructions as steps to tick off. */
  asSteps?: boolean;
  onOpenSources: () => void;
  children?: ReactNode;
}) {
  const guide = asSteps && !phase ? readSteps(message.content) : null;
  const sources = shownSources(message);
  const answered = !phase && message.found !== false;
  const unsure = answered && sources.length > 0 && !message.cited?.length;
  return (
    <article aria-busy={phase !== null} className="flex gap-3 max-sm:flex-col">
      <span
        aria-hidden
        className="grid size-8 shrink-0 place-items-center rounded-md bg-brand-deep text-[#c0ec3f]"
      >
        <Sparkles size={16} />
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex items-center gap-2 pt-1 max-sm:hidden">
          <span className="font-medium">Private AI</span>
          {message.model && <Badge tone="success">{message.model}</Badge>}
        </div>
        {message.content && (
          <div className="answer">
            {guide ? (
              <>
                <Text>{guide.before}</Text>
                <Steps steps={guide.steps} />
                <Text>{guide.after}</Text>
              </>
            ) : (
              <Text>{message.content}</Text>
            )}
          </div>
        )}
        {phase && (
          <p role="status" className="flex animate-pulse items-center gap-2 text-xs text-success">
            <Search size={14} aria-hidden /> {PHASES[phase]}
            {phase === "searching" && <SlowStart />}
          </p>
        )}
        {message.found === false && !phase && <SearchedIn me={me} />}
        {answered && !!message.unverified_numbers?.length && (
          <Notice tone="warning">
            Con số {message.unverified_numbers.join(", ")} không có trong đoạn trích nào. Hãy kiểm
            tra lại trước khi dùng.
          </Notice>
        )}
        {message.truncated && (
          <p className="text-xs text-warning">Câu trả lời bị cắt vì đã đạt độ dài tối đa.</p>
        )}
        {message.error && <Notice>{messageFor(message.error)}</Notice>}
        {answered && sources.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold tracking-wider text-tertiary uppercase">
              {unsure ? "Đoạn đã đọc, hãy tự đối chiếu" : "Nguồn tham khảo"}
            </p>
            <div className="flex flex-wrap gap-2">
              {sources.map((s) => (
                <button
                  key={s.index}
                  type="button"
                  onClick={onOpenSources}
                  className="flex max-w-full items-center gap-1.5 rounded-md border bg-subtle px-2 py-1 text-xs hover:bg-muted"
                >
                  <span className="rounded-sm bg-success-subtle px-1.5 font-mono text-success">
                    {s.index}
                  </span>
                  <FileText size={13} aria-hidden className="shrink-0 text-secondary" />
                  <span className="truncate font-medium">{s.name}</span>
                  <span className="max-w-40 truncate text-tertiary">{s.location}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!phase && message.content && <Footer message={message} />}
        {!phase && children}
      </div>
    </article>
  );
}

/** No links or images: a document could use one to send data to another site. */
function Text({ children }: { children: string }) {
  return (
    <Markdown remarkPlugins={[remarkGfm]} disallowedElements={["a", "img"]} unwrapDisallowed>
      {children}
    </Markdown>
  );
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="list-none! space-y-2! pl-0!">
      {steps.map((step, i) => (
        <li key={i}>
          <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-checked:bg-canvas has-checked:text-tertiary">
            <input type="checkbox" className="mt-1.5 size-4 shrink-0 accent-[#1f7d37]" />
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-subtle text-xs font-semibold text-brand">
              {i + 1}
            </span>
            <span className="min-w-0 whitespace-pre-line">{step}</span>
          </label>
        </li>
      ))}
    </ol>
  );
}

function SearchedIn({ me }: { me: Me }) {
  return (
    <div className="flex gap-4 rounded-lg bg-canvas p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-md bg-surface text-brand">
        <Lock size={18} aria-hidden />
      </span>
      <div>
        <p className="font-medium">Chỉ tìm trong tài liệu bạn được xem</p>
        <p className="text-secondary">
          Gồm tài liệu của phòng {[me.department, ...me.readable_departments].join(", ")} và tài
          liệu chung. Nếu cần tài liệu của phòng khác, hãy hỏi trưởng phòng đó.
        </p>
      </div>
    </div>
  );
}

function Footer({ message }: { message: Message }) {
  const [copied, setCopied] = useState(false);
  const facts = [
    message.duration_ms && `${number(message.duration_ms / 1000)} giây`,
    message.completion_tokens && `${message.completion_tokens} token`,
  ].filter(Boolean);
  return (
    <div className="flex items-center justify-between">
      {typeof navigator !== "undefined" && navigator.clipboard ? (
        <IconButton
          icon={copied ? Check : Copy}
          label={copied ? "Đã chép" : "Sao chép câu trả lời"}
          onClick={() =>
            void navigator.clipboard.writeText(message.content).then(() => setCopied(true))
          }
          className="-ml-2"
        />
      ) : (
        <span />
      )}
      <span className="font-mono text-xs text-tertiary">{facts.join(" · ")}</span>
    </div>
  );
}
