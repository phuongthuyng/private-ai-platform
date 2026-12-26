"use client";

import { CircleCheck, LifeBuoy } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useApi } from "@/lib/api";
import type { Assistant, Doc, Message } from "@/lib/types";
import { useChat } from "@/lib/use-chat";
import { Answer } from "./answer";
import { useApp } from "./app-context";
import { Composer } from "./composer";
import { Page } from "./page";
import { SourcesPanel } from "./sources-panel";
import { TicketDialog } from "./ticket-dialog";
import { Button, Loading, Notice } from "./ui";

const SUGGESTIONS: Record<Assistant | "all", string[]> = {
  all: [
    "Mỗi năm được nghỉ phép bao nhiêu ngày?",
    "Quy trình đề nghị thanh toán",
    "Cách kết nối VPN",
    "Máy tính bị lỗi thì báo cho ai?",
  ],
  hr: [
    "Mỗi năm được nghỉ phép bao nhiêu ngày?",
    "Đi làm muộn bị xử lý thế nào?",
    "Khi nào được xét tăng lương?",
  ],
  it: ["Không kết nối được VPN", "Quên mật khẩu máy tính", "Máy in báo kẹt giấy"],
};

export function Chat({
  initialId,
  assistant: newAssistant,
  onSaved,
  aside,
  onTicket,
}: {
  initialId: number | null;
  assistant: Assistant | null;
  onSaved: (id: number | null) => void;
  /** Shown beside the conversation, or below the welcome text on a small screen. */
  aside?: ReactNode;
  onTicket?: () => void;
}) {
  const { me, conversations } = useApp();
  const { messages, assistant, phase, loading, error, send, stop } = useChat(
    initialId,
    onSaved,
    newAssistant,
  );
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
    void send(question, assistant !== null || useDocuments);
    input.current?.focus();
  }

  const composer = (
    <Composer
      me={me}
      assistant={assistant}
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
        <div className="flex min-h-0 flex-1">
          <div className="chat-glow flex min-w-0 flex-1 flex-col overflow-y-auto p-4">
            <div className="m-auto w-full max-w-190 space-y-6">
              {assistant ? <AssistantWelcome assistant={assistant} /> : <Welcome />}
              {failure}
              {composer}
              <div className="flex flex-wrap justify-center gap-2">
                {SUGGESTIONS[assistant ?? "all"].map((question) => (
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
              {aside && <div className="xl:hidden">{aside}</div>}
            </div>
            <p className="pt-6 text-center text-xs text-secondary">
              AI có thể sai. Hãy kiểm tra nguồn trích dẫn với thông tin quan trọng.
            </p>
          </div>
          {aside && <Aside>{aside}</Aside>}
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
                    asSteps={assistant === "it"}
                    onOpenSources={() => setOpenSources(i)}
                  >
                    {assistant === "it" && i === messages.length - 1 && (
                      <Outcome messages={messages} onTicket={onTicket} />
                    )}
                  </Answer>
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
        {shown ? (
          <SourcesPanel message={shown} onClose={() => setOpenSources(null)} />
        ) : (
          aside && <Aside>{aside}</Aside>
        )}
      </div>
    </Page>
  );
}

function Aside({ children }: { children: ReactNode }) {
  return (
    <aside className="w-90 shrink-0 overflow-y-auto border-l p-5 max-xl:hidden">{children}</aside>
  );
}

/** Asks whether the steps helped, and turns the conversation into a ticket if not. */
function Outcome({ messages, onTicket }: { messages: Message[]; onTicket?: () => void }) {
  const [state, setState] = useState<"solved" | "asking" | "sent" | null>(null);
  const asked = messages.filter((m) => m.role === "user").map((m) => m.content);
  const answer = messages.at(-1);

  if (state === "solved" || state === "sent") {
    return (
      <p role="status" className="flex items-center gap-2 text-success">
        <CircleCheck size={18} aria-hidden />
        {state === "solved" ? "Tốt quá, vậy là xong." : "Đã gửi yêu cầu. IT sẽ trả lời sớm."}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {answer?.found !== false && (
        <Button icon={CircleCheck} onClick={() => setState("solved")}>
          Đã xử lý được
        </Button>
      )}
      <Button variant="primary" icon={LifeBuoy} onClick={() => setState("asking")}>
        {answer?.found === false ? "Gửi yêu cầu cho IT" : "Vẫn lỗi, gửi yêu cầu cho IT"}
      </Button>
      {state === "asking" && (
        <TicketDialog
          title={asked[0]}
          description={
            answer?.found === false
              ? asked.join("\n")
              : `${asked.join("\n")}\n\nĐã làm theo hướng dẫn của trợ lý AI nhưng vẫn lỗi.`
          }
          onClose={() => setState(null)}
          onDone={() => {
            setState("sent");
            onTicket?.();
          }}
        />
      )}
    </div>
  );
}

function AssistantWelcome({ assistant }: { assistant: Assistant }) {
  const { me } = useApp();
  return (
    <div className="space-y-3 text-center">
      <h1 className="text-4xl leading-tight text-balance sm:text-5xl">
        {assistant === "hr" ? "Hỏi trợ lý nhân sự" : "Bạn đang gặp lỗi gì?"}
      </h1>
      <p className="text-base text-secondary">
        {assistant === "it"
          ? "Trợ lý tìm cách xử lý trong hướng dẫn của công ty. Nếu vẫn lỗi, gửi yêu cầu cho IT."
          : me.hr_documents
            ? `Trả lời từ ${me.hr_documents} tài liệu nhân sự bạn được xem, luôn kèm nguồn.`
            : "Chưa có tài liệu nhân sự nào bạn được xem. Phòng Nhân sự có thể mở quyền ở mục Tài liệu."}
      </p>
    </div>
  );
}

function Welcome() {
  const { me } = useApp();
  const { data } = useApi<Doc[]>("/api/documents");
  const count = data?.filter((d) => d.readable && d.chunks > 0).length;
  return (
    <div className="space-y-3 text-center">
      <h1 className="text-4xl leading-tight text-balance sm:text-5xl">
        Chào {me.full_name.trim().split(/\s+/).at(-1)}, hôm nay bạn cần gì?
      </h1>
      <p className="text-base text-secondary">
        {count === 0
          ? "Chưa có tài liệu nào bạn được xem. Trưởng phòng hoặc IT có thể tải lên ở mục Tài liệu."
          : `Hỏi trên ${count ?? "…"} tài liệu của phòng ${me.department} và tài liệu chung. Câu trả lời luôn kèm nguồn.`}
      </p>
    </div>
  );
}
