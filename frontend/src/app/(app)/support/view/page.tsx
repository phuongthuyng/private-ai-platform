"use client";

import { CircleCheck, FileText, RefreshCw, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AccessRequest } from "@/components/access-request";
import { useApp } from "@/components/app-context";
import { Page } from "@/components/page";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Facts,
  Loading,
  Notice,
  Pills,
  SelectField,
  TextField,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { fileError } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { CATEGORIES, PRIORITIES, TICKET_STATUS, ticketCode, timeLeft } from "@/lib/tickets";
import type { TicketDetail } from "@/lib/types";

const POLL_MS = 15_000;
const POLL_FAST_MS = 3_000;

export default function TicketPage() {
  const id = Number(useSearchParams().get("id"));
  const [waiting, setWaiting] = useState(false);
  const { data, error, reload } = useApi<TicketDetail>(
    `/api/tickets/${id}`,
    waiting ? POLL_FAST_MS : POLL_MS,
  );
  const busy = data?.job_status === "queued" || data?.job_status === "processing";
  if (data && waiting !== busy) setWaiting(busy);

  if (!data) {
    return (
      <Page title="Yêu cầu hỗ trợ">
        <Loading error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page title={`${ticketCode(data.id)} · ${data.title}`} plain>
      <div className="flex min-h-0 flex-1 max-lg:flex-col max-lg:overflow-y-auto">
        <Thread key={data.id} ticket={data} waiting={busy} reload={reload} />
        <aside className="w-full shrink-0 space-y-6 p-4 max-lg:border-t sm:p-6 lg:w-88 lg:overflow-y-auto lg:border-l">
          <Details ticket={data} waiting={busy} reload={reload} />
        </aside>
      </div>
    </Page>
  );
}

function Thread({
  ticket,
  waiting,
  reload,
}: {
  ticket: TicketDetail;
  waiting: boolean;
  reload: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const count = ticket.messages.length;
  // The braces matter: scrollIntoView returns a promise in newer browsers, and
  // React would call it as the cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [count]);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 p-4 sm:p-8 lg:overflow-y-auto">
        <Entry author={ticket.requester} at={ticket.created_at} text={ticket.description} />
        {ticket.messages.map((m) => (
          <Entry
            key={m.id}
            author={m.author}
            at={m.created_at}
            text={m.content}
            internal={m.internal}
          />
        ))}
        {ticket.status === "done" && (
          <p className="flex items-center gap-2 text-success">
            <CircleCheck size={18} aria-hidden /> Đã đóng lúc {dateTime(ticket.closed_at!)}. Người
            gửi viết tiếp thì yêu cầu được mở lại.
          </p>
        )}
        <div ref={end} />
      </div>
      <Reply ticket={ticket} waiting={waiting} reload={reload} />
    </div>
  );
}

function Entry({
  author,
  at,
  text,
  internal,
}: {
  author: string;
  at: string;
  text: string;
  internal?: boolean;
}) {
  return (
    <article className="flex max-w-190 gap-3">
      <Avatar name={author} />
      <div
        className={`min-w-0 flex-1 rounded-lg border p-4 ${internal ? "border-dashed bg-warning-subtle" : ""}`}
      >
        <p className="mb-1 flex flex-wrap items-center gap-2">
          <span className="font-medium">{author}</span>
          <span className="text-xs text-tertiary">{dateTime(at)}</span>
          {internal && <Badge tone="warning">Ghi chú nội bộ</Badge>}
        </p>
        <p className="break-words whitespace-pre-wrap">{text}</p>
      </div>
    </article>
  );
}

function Reply({
  ticket,
  waiting,
  reload,
}: {
  ticket: TicketDetail;
  waiting: boolean;
  reload: () => void;
}) {
  const { me } = useApp();
  const agent = ticket.ai !== undefined;
  const [mode, setMode] = useState<"reply" | "note">("reply");
  // The draft is only offered until someone from the helpdesk has answered.
  const answered = ticket.messages.some((m) => !m.internal && m.author_id !== ticket.requester_id);
  const draft = answered || ticket.requester_id === me.id ? "" : (ticket.ai?.draft ?? "");
  // null means untouched: a draft that arrives later never replaces typed text.
  const [typed, setTyped] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  const internal = agent && mode === "note";
  const text = internal ? note : (typed ?? draft);
  const isDraft = !internal && !!draft && text === draft;

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = { content: text, internal };
    const path = `/api/tickets/${ticket.id}/messages`;
    if (!(await run(() => api(path, { method: "POST", body })))) return;
    if (internal) setNote("");
    else setTyped("");
    reload();
  }
  async function redraft() {
    if (!(await run(() => api(`/api/tickets/${ticket.id}/draft`, { method: "POST" })))) return;
    setTyped(null);
    reload();
  }

  return (
    <form onSubmit={send} className="space-y-3 border-t bg-surface p-4 sm:px-8">
      {agent && (
        <Pills
          label="Loại tin nhắn"
          value={mode}
          onChange={setMode}
          items={[
            { id: "reply", label: "Trả lời người gửi" },
            { id: "note", label: "Ghi chú nội bộ" },
          ]}
        />
      )}
      {isDraft && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone="brand">
            <Sparkles size={12} aria-hidden /> Bản nháp của AI, chưa gửi
          </Badge>
          {ticket.ai?.sources?.map((s) => (
            <Link
              key={s.chunk_id}
              href={`/documents/view?id=${s.document_id}&p=${s.chunk_id}`}
              className="flex items-center gap-1 text-brand hover:underline"
            >
              <FileText size={13} aria-hidden /> {s.name}, {s.location}
            </Link>
          ))}
        </div>
      )}
      {isDraft && !!ticket.ai?.unverified_numbers?.length && (
        <Notice tone="warning">
          Con số {ticket.ai.unverified_numbers.join(", ")} không có trong tài liệu nào. Hãy kiểm tra
          trước khi gửi.
        </Notice>
      )}
      <TextField
        label={internal ? "Ghi chú, người gửi không thấy" : "Tin nhắn"}
        value={text}
        onChange={(e) => (internal ? setNote(e.target.value) : setTyped(e.target.value))}
        maxLength={4_000}
        rows={3}
        required
        className="max-h-60"
      />
      {error && <Notice>{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        {agent && !answered && !internal && (
          <Button icon={RefreshCw} busy={busy || waiting} onClick={() => void redraft()}>
            {waiting ? "AI đang soạn…" : draft ? "Viết lại" : "Nhờ AI soạn"}
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          icon={Send}
          busy={busy}
          disabled={!text.trim()}
        >
          {internal ? "Lưu ghi chú" : "Gửi trả lời"}
        </Button>
      </div>
    </form>
  );
}

function Details({
  ticket: t,
  waiting,
  reload,
}: {
  ticket: TicketDetail;
  waiting: boolean;
  reload: () => void;
}) {
  const { busy, error, run } = useAction();
  const agent = t.ai !== undefined;
  const people = useApi<{ id: number; full_name: string }[]>(agent ? "/api/tickets/agents" : null);
  const left = timeLeft(t);
  const status = TICKET_STATUS[t.status];

  async function change(body: Record<string, unknown>) {
    if (await run(() => api(`/api/tickets/${t.id}`, { method: "PATCH", body }))) reload();
  }

  return (
    <>
      <div className="space-y-2">
        <h1 className="text-xl leading-7 break-words">{t.title}</h1>
        <div className="flex flex-wrap gap-2">
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
          {t.status !== "done" && <Badge tone={left.tone}>{left.text}</Badge>}
        </div>
      </div>
      {error && <Notice>{error}</Notice>}
      {agent && (
        <Suggestion ticket={t} waiting={waiting} busy={busy} onAccept={(body) => void change(body)} />
      )}
      {agent && <AccessRequest ticket={t} reload={reload} />}
      {agent && (
        <div className="space-y-4">
          <SelectField
            label="Loại"
            value={t.category ?? ""}
            disabled={busy}
            onChange={(e) => void change({ category: e.target.value })}
          >
            <option value="" disabled>
              Chưa chọn
            </option>
            {Object.entries(CATEGORIES).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Mức ưu tiên"
            value={t.priority ?? ""}
            disabled={busy}
            hint="Cao 1 giờ, trung bình 8 giờ, thấp 24 giờ làm việc."
            onChange={(e) => void change({ priority: e.target.value })}
          >
            <option value="" disabled>
              Chưa chọn
            </option>
            {Object.entries(PRIORITIES).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Người phụ trách"
            value={t.assignee_id ?? ""}
            disabled={busy || !people.data}
            onChange={(e) => void change({ assignee_id: Number(e.target.value) || null })}
          >
            <option value="">Chưa giao</option>
            {people.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </SelectField>
        </div>
      )}
      <Facts
        items={[
          ["Người gửi", t.requester],
          ["Phòng ban", t.department],
          ["Thiết bị", t.device ?? "–"],
          ["Gửi lúc", dateTime(t.created_at)],
          ["Hạn xử lý", dateTime(t.due_at)],
          ...(agent
            ? ([["Cùng loại, 30 ngày qua", `${t.similar ?? 0} yêu cầu khác`]] as [string, string][])
            : ([["Người phụ trách", t.assignee ?? "Chưa có"]] as [string, string][])),
        ]}
      />
      {t.status !== "done" ? (
        <Button
          icon={CircleCheck}
          busy={busy}
          onClick={() => void change({ status: "done" })}
          className="w-full"
        >
          {agent ? "Đóng yêu cầu" : "Đã xử lý xong, đóng yêu cầu"}
        </Button>
      ) : (
        agent && (
          <Button
            icon={RefreshCw}
            busy={busy}
            onClick={() => void change({ status: "in_progress" })}
            className="w-full"
          >
            Mở lại
          </Button>
        )
      )}
    </>
  );
}

function Suggestion({
  ticket: { ai, category, priority, job_status, job_error },
  waiting,
  busy,
  onAccept,
}: {
  ticket: TicketDetail;
  waiting: boolean;
  busy: boolean;
  onAccept: (body: { category?: string; priority?: string }) => void;
}) {
  if (waiting) {
    return (
      <Card className="bg-ai-subtle!">
        <p role="status" className="animate-pulse text-success">
          AI đang đọc yêu cầu…
        </p>
      </Card>
    );
  }
  if (job_status === "failed") {
    return (
      <Notice tone="warning" title="AI chưa gợi ý được">
        {fileError(job_error ?? null)}. Vẫn phân loại và trả lời bình thường được.
      </Notice>
    );
  }
  if (!ai?.category || !ai.priority) return null;
  const same = ai.category === category && ai.priority === priority;
  return (
    <Card className="space-y-3 bg-ai-subtle!">
      <p className="flex items-center gap-2 font-medium">
        <Sparkles size={16} aria-hidden className="text-brand" /> AI gợi ý
      </p>
      <p className="first-letter:uppercase">{ai.reason}</p>
      <div className="flex flex-wrap gap-2">
        <Badge>{CATEGORIES[ai.category]}</Badge>
        <Badge tone={ai.priority === "high" ? "danger" : "neutral"}>
          Ưu tiên {PRIORITIES[ai.priority].toLowerCase()}
        </Badge>
      </div>
      {!category && !priority ? (
        <Button
          busy={busy}
          onClick={() => onAccept({ category: ai.category, priority: ai.priority })}
        >
          Dùng gợi ý này
        </Button>
      ) : (
        <p className="text-xs text-secondary">
          {same ? "Đã dùng gợi ý này." : "Người xử lý đã chọn khác gợi ý."}
        </p>
      )}
    </Card>
  );
}
