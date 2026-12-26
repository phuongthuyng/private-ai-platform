"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApp } from "@/components/app-context";
import { Page, PageTitle } from "@/components/page";
import { Badge, Empty, Loading, Notice, Pills, Table } from "@/components/ui";
import { useApi } from "@/lib/api";
import { ago } from "@/lib/format";
import {
  CATEGORIES,
  isUrgent,
  PRIORITIES,
  TICKET_STATUS,
  ticketCode,
  timeLeft,
} from "@/lib/tickets";
import type { Ticket } from "@/lib/types";

const POLL_MS = 30_000;
type Filter = "all" | "mine" | "free" | "urgent" | "closed";

export default function QueuePage() {
  const { me } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const open = useApi<Ticket[]>("/api/tickets?scope=queue", POLL_MS);
  const closed = useApi<Ticket[]>(
    filter === "closed" ? "/api/tickets?scope=queue&closed=true" : null,
  );
  const { data, error, reload } = filter === "closed" ? closed : open;
  const tickets = open.data ?? [];
  const lists: Record<Exclude<Filter, "closed">, Ticket[]> = {
    all: tickets,
    mine: tickets.filter((t) => t.assignee_id === me.id),
    free: tickets.filter((t) => !t.assignee_id),
    urgent: tickets.filter((t) => isUrgent(t)),
  };
  const shown = filter === "closed" ? (data ?? []) : lists[filter];

  return (
    <Page title="Yêu cầu hỗ trợ">
      <PageTitle title={open.data ? `${tickets.length} yêu cầu đang mở` : "Yêu cầu đang mở"}>
        AI gợi ý loại và mức ưu tiên. Hạn xử lý tính theo giờ làm việc.
      </PageTitle>
      <Pills
        label="Lọc yêu cầu"
        value={filter}
        onChange={setFilter}
        items={[
          { id: "all", label: "Tất cả", count: lists.all.length },
          { id: "mine", label: "Của tôi", count: lists.mine.length },
          { id: "free", label: "Chưa giao", count: lists.free.length },
          { id: "urgent", label: "Sắp quá hạn", count: lists.urgent.length },
          { id: "closed", label: "Đã đóng" },
        ]}
      />
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        <>
          {!!error && <Notice>Không cập nhật được danh sách, đang hiện dữ liệu cũ.</Notice>}
          {shown.length ? (
            <Tickets tickets={shown} />
          ) : (
            <Empty title="Không có yêu cầu nào trong mục này" />
          )}
        </>
      )}
    </Page>
  );
}

function Tickets({ tickets }: { tickets: Ticket[] }) {
  const router = useRouter();
  return (
    <>
      <ul className="space-y-2 md:hidden">
        {tickets.map((t) => (
          <li key={t.id}>
            <Link
              href={`/support/view?id=${t.id}`}
              className="block space-y-2 rounded-lg border p-4 hover:bg-canvas"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-tertiary">{ticketCode(t.id)}</span>
                <TimeLeft ticket={t} />
              </span>
              <span className="block font-medium break-words">{t.title}</span>
              <span className="block text-xs text-secondary">
                {t.requester} · {t.department}
              </span>
              <span className="flex flex-wrap gap-2">
                <Labels ticket={t} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="max-md:hidden">
        <Table head={["Mã", "Yêu cầu", "Người gửi", "Phân loại", "Trạng thái", "Hạn xử lý"]}>
          {tickets.map((t) => (
            <tr
              key={t.id}
              onClick={() => router.push(`/support/view?id=${t.id}`)}
              className="cursor-pointer hover:bg-canvas"
            >
              <td className="font-mono text-xs whitespace-nowrap">{ticketCode(t.id)}</td>
              <td>
                <Link
                  href={`/support/view?id=${t.id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="line-clamp-2 font-medium hover:underline"
                >
                  {t.title}
                </Link>
                <span className="text-xs text-secondary">gửi {ago(t.created_at)}</span>
              </td>
              <td>
                {t.requester}
                <span className="block text-xs text-secondary">{t.department}</span>
              </td>
              <td>
                <span className="flex flex-wrap gap-1.5">
                  <Labels ticket={t} />
                </span>
              </td>
              <td>
                <Badge tone={TICKET_STATUS[t.status].tone} dot>
                  {TICKET_STATUS[t.status].label}
                </Badge>
                {t.assignee && <span className="block text-xs text-secondary">{t.assignee}</span>}
              </td>
              <td>
                <TimeLeft ticket={t} />
              </td>
            </tr>
          ))}
        </Table>
      </div>
    </>
  );
}

function TimeLeft({ ticket }: { ticket: Ticket }) {
  const { text, tone } = timeLeft(ticket);
  return <Badge tone={tone}>{text}</Badge>;
}

/** What a person confirmed, or the suggestion marked as such. */
function Labels({ ticket: { category, priority, ai, job_status } }: { ticket: Ticket }) {
  const kind = category ?? ai?.category;
  const level = priority ?? ai?.priority;
  if (!kind && !level) {
    const waiting = job_status === "queued" || job_status === "processing";
    return <Badge>{waiting ? "AI đang đọc…" : "Chưa phân loại"}</Badge>;
  }
  return (
    <>
      {kind && <Badge>{category ? CATEGORIES[kind] : `Gợi ý: ${CATEGORIES[kind]}`}</Badge>}
      {level && (
        <Badge tone={level === "high" ? "danger" : "neutral"}>
          {priority ? `Ưu tiên ${PRIORITIES[level].toLowerCase()}` : `Gợi ý: ${PRIORITIES[level]}`}
        </Badge>
      )}
    </>
  );
}
