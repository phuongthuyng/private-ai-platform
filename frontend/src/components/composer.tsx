"use client";

import { ArrowUp, BookOpen, ShieldCheck, Square } from "lucide-react";
import { type RefObject, useState } from "react";
import type { Assistant, Me } from "@/lib/types";

const MAX_LENGTH = { documents: 2_000, chat: 8_000 };

const ASSISTANTS: Record<Assistant, { label: string; placeholder: string }> = {
  hr: { label: "Tài liệu nhân sự", placeholder: "Hỏi về nghỉ phép, lương, bảo hiểm…" },
  it: { label: "Hướng dẫn IT", placeholder: "Mô tả lỗi đang gặp, càng cụ thể càng tốt…" },
};

export function Composer({
  me,
  assistant,
  busy,
  inputRef,
  useDocuments,
  onToggleDocuments,
  onSend,
  onStop,
}: {
  me: Me;
  assistant?: Assistant | null;
  busy: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  useDocuments: boolean;
  onToggleDocuments: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState("");

  function send() {
    if (busy || !text.trim()) return;
    onSend(text.trim());
    setText("");
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="rounded-xl border bg-surface p-3 shadow-md focus-within:border-brand"
    >
      <textarea
        ref={inputRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // While a Vietnamese input method is composing, Enter confirms the word.
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        rows={1}
        maxLength={useDocuments ? MAX_LENGTH.documents : MAX_LENGTH.chat}
        aria-label="Câu hỏi"
        placeholder={
          assistant
            ? ASSISTANTS[assistant].placeholder
            : useDocuments
              ? "Hỏi về quy trình, chính sách, tài liệu của công ty…"
              : "Hỏi trợ lý AI…"
        }
        className="field-sizing-content max-h-48 min-h-10 w-full resize-none bg-transparent px-2 py-1.5 text-base outline-none placeholder:text-tertiary"
      />
      <div className="flex items-center gap-2">
        {assistant ? (
          <span className="flex min-h-8 min-w-0 items-center gap-1.5 rounded-full bg-brand-subtle px-3 text-xs font-medium text-brand">
            <BookOpen size={14} aria-hidden className="shrink-0" />
            <span className="truncate">{ASSISTANTS[assistant].label}</span>
          </span>
        ) : (
          <button
            type="button"
            role="switch"
            aria-checked={useDocuments}
            onClick={onToggleDocuments}
            title={
              useDocuments
                ? "Câu trả lời lấy từ tài liệu và kèm nguồn. Bấm để hỏi tự do."
                : "Đang hỏi tự do, câu trả lời không có nguồn. Bấm để hỏi trong tài liệu."
            }
            className={`flex min-h-8 min-w-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium ${
              useDocuments ? "bg-brand-subtle text-brand" : "bg-canvas text-secondary"
            }`}
          >
            <BookOpen size={14} aria-hidden className="shrink-0" />
            <span className="truncate">
              {useDocuments
                ? `Tài liệu: ${[me.department, ...me.readable_departments, "Chung"].join(" + ")}`
                : "Không dùng tài liệu"}
            </span>
          </button>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-secondary max-sm:hidden">
          <ShieldCheck size={14} aria-hidden className="text-brand" /> Xử lý nội bộ
        </span>
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Dừng trả lời"
            className="grid size-9 shrink-0 place-items-center rounded-full border border-strong hover:bg-canvas max-sm:ml-auto"
          >
            <Square size={14} aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="Gửi câu hỏi"
            disabled={!text.trim()}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-on-accent disabled:opacity-50 max-sm:ml-auto"
          >
            <ArrowUp size={18} aria-hidden />
          </button>
        )}
      </div>
    </form>
  );
}
