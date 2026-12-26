"use client";

import { useEffect, useRef, useState } from "react";
import { useApi } from "@/lib/api";
import type { Doc } from "@/lib/types";
import { useChat } from "@/lib/use-chat";
import { Answer } from "./answer";
import { useApp } from "./app-context";
import { Composer } from "./composer";
import { Page } from "./page";
import { SourcesPanel } from "./sources-panel";
import { Button, Loading, Notice } from "./ui";

const SUGGESTIONS = [
  "Mỗi năm được nghỉ phép bao nhiêu ngày?",
  "Quy trình đề nghị thanh toán",
  "Cách kết nối VPN",
  "Máy tính bị lỗi thì báo cho ai?",
];

export function Chat({
  initialId,
  onSaved,
}: {
  initialId: number | null;
  onSaved: (id: number | null) => void;
}) {
  const { me, conversations } = useApp();
  const { messages, phase, loading, error, send, stop } = useChat(initialId, onSaved);
  const [useDocuments, setUseDocuments] = useState(true);
  const [openSources, setOpenSources] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const title = conversations.find((c) => c.id === initialId)?.title;

  useEffect(() => {
    if (following.current) end.current?.scrollIntoView({ block: "end" });
  }, [messages, phase]);

  function ask(question: string) {
    following.current = true;
    void send(question, useDocuments);
    input.current?.focus();
  }

  const composer = (
    <Composer
      me={me}
      busy={phase !== null}
      inputRef={input}
      useDocuments={useDocuments}
      onToggleDocuments={() => setUseDocuments((on) => !on)}
      onSend={ask}
      onStop={stop}
    />
  );
  const failure = error && (
    <Notice>
      {error.text}
      {error.question && (
        <Button variant="link" onClick={() => ask(error.question!)}>
          Thử lại
        </Button>
      )}
    </Notice>
  );

  if (!messages.length && !loading && initialId === null) {
    return (
      <Page title="" plain>
        <div className="chat-glow flex flex-1 flex-col overflow-y-auto p-4">
          <div className="m-auto w-full max-w-190 space-y-6">
            <Welcome name={me.full_name} department={me.department} />
            {failure}
            {composer}
            <div className="flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  onClick={() => ask(question)}
                  className="rounded-full border bg-surface px-4 py-2 font-medium hover:bg-canvas"
                >
                  {question}
                </button>
              ))}
            </div>
          </div>
          <p className="pt-6 text-center text-xs text-secondary">
            AI có thể sai. Hãy kiểm tra nguồn trích dẫn với thông tin quan trọng.
          </p>
        </div>
      </Page>
    );
  }

  const shown = openSources === null ? undefined : messages[openSources];
  return (
    <Page title={title ?? "Cuộc trò chuyện mới"} plain>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div
            className="min-h-0 flex-1 overflow-y-auto px-4 py-6"
            onScroll={({ currentTarget: box }) => {
              // Stops following the answer once the reader scrolls up.
              following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
            }}
          >
            <div className="mx-auto max-w-190 space-y-6">
              {loading && <Loading />}
              {messages.map((message, i) =>
                message.role === "user" ? (
                  <p
                    key={i}
                    className="ml-auto w-fit max-w-[85%] rounded-lg bg-canvas px-4 py-3 text-base wrap-break-word whitespace-pre-wrap"
                  >
                    {message.content}
                  </p>
                ) : (
                  <Answer
                    key={i}
                    message={message}
                    phase={i === messages.length - 1 ? phase : null}
                    me={me}
                    onOpenSources={() => setOpenSources(i)}
                  />
                ),
              )}
              {phase && messages.at(-1)?.role === "user" && (
                <p role="status" className="animate-pulse text-xs text-success">
                  Đang tìm trong tài liệu…
                </p>
              )}
              {failure}
              <div ref={end} />
            </div>
          </div>
          <div className="mx-auto w-full max-w-198 px-4 pb-4">{composer}</div>
        </div>
        {shown && <SourcesPanel message={shown} onClose={() => setOpenSources(null)} />}
      </div>
    </Page>
  );
}

function Welcome({ name, department }: { name: string; department: string }) {
  const { data } = useApi<Doc[]>("/api/documents");
  const count = data?.filter((d) => d.readable && d.chunks > 0).length;
  return (
    <div className="space-y-3 text-center">
      <h1 className="text-4xl leading-tight text-balance sm:text-5xl">
        Chào {name.trim().split(/\s+/).at(-1)}, hôm nay bạn cần gì?
      </h1>
      <p className="text-base text-secondary">
        {count === 0
          ? "Chưa có tài liệu nào bạn được xem. Trưởng phòng hoặc IT có thể tải lên ở mục Tài liệu."
          : `Hỏi trên ${count ?? "…"} tài liệu của phòng ${department} và tài liệu chung. Câu trả lời luôn kèm nguồn.`}
      </p>
    </div>
  );
}
