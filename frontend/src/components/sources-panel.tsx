"use client";

import { Eye, X } from "lucide-react";
import Link from "next/link";
import { markNumbers, shownSources } from "@/lib/chat";
import { number } from "@/lib/format";
import type { Message } from "@/lib/types";
import { IconButton } from "./ui";

export function SourcesPanel({ message, onClose }: { message: Message; onClose: () => void }) {
  const sources = shownSources(message);
  return (
    <aside
      aria-label="Nguồn tham khảo"
      className="flex shrink-0 flex-col overflow-y-auto border-l bg-surface p-4 max-xl:fixed max-xl:inset-y-0 max-xl:right-0 max-xl:z-10 max-xl:w-[min(100%,24rem)] max-xl:shadow-xl xl:w-98"
    >
      <div className="flex items-center justify-between">
        <h2 className="font-sans text-base tracking-normal">Nguồn tham khảo</h2>
        <IconButton icon={X} label="Đóng nguồn tham khảo" onClick={onClose} />
      </div>
      <p className="mb-4 text-xs text-secondary">
        {sources.length} đoạn trích từ {new Set(sources.map((s) => s.document_id)).size} tài liệu.
        Con số được tô đậm có trong câu trả lời.
      </p>
      <ul className="space-y-3">
        {sources.map((s) => (
          <li key={s.index} className="space-y-3 rounded-lg border p-4">
            <div className="flex items-start gap-2">
              <span className="rounded-sm bg-success-subtle px-1.5 font-mono text-xs leading-5.5 text-success">
                {s.index}
              </span>
              <p className="min-w-0 font-medium break-words">{s.name}</p>
            </div>
            <p className="text-xs text-secondary">
              {s.location} · bản {s.version} · độ liên quan {number(Math.round(s.score * 100))}%
            </p>
            {s.excerpt === null ? (
              <p className="rounded-md bg-canvas p-3 text-tertiary">
                Đoạn này không còn xem được: tài liệu đã được thay, bị xóa hoặc bạn không còn quyền.
              </p>
            ) : (
              <>
                <blockquote className="rounded-md border-l-3 border-l-[#1f7d37] bg-canvas p-3 break-words whitespace-pre-line">
                  {markNumbers(s.excerpt, message.content).map((part, i) =>
                    part.marked ? (
                      <mark key={i} className="bg-transparent font-semibold text-brand">
                        {part.text}
                      </mark>
                    ) : (
                      part.text
                    ),
                  )}
                </blockquote>
                <Link
                  href={`/documents/view?id=${s.document_id}&p=${s.chunk_id}`}
                  className="flex w-fit items-center gap-1.5 font-medium text-brand hover:underline"
                >
                  <Eye size={16} aria-hidden /> Mở trong tài liệu
                </Link>
              </>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}
