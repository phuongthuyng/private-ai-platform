"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Conversation } from "@/components/conversation";
import { TicketDialog } from "@/components/ticket-dialog";
import { Badge, Button, Loading } from "@/components/ui";
import { useApi } from "@/lib/api";
import { ago } from "@/lib/format";
import { TICKET_STATUS, ticketCode } from "@/lib/tickets";
import type { Ticket } from "@/lib/types";

const POLL_MS = 60_000;

export default function SupportPage() {
  const { data, error, reload } = useApi<Ticket[]>("/api/tickets", POLL_MS);
  const [creating, setCreating] = useState(false);

  const mine = (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-sans text-base tracking-normal">Yêu cầu của tôi</h2>
        <Button icon={Plus} onClick={() => setCreating(true)}>
          Tạo yêu cầu
        </Button>
      </div>
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : data.length ? (
        <ul className="space-y-2">
          {data.map((t) => (
            <li key={t.id}>
              <Link
                href={`/support/view?id=${t.id}`}
                className="block space-y-2 rounded-lg border bg-surface p-4 hover:border-brand"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-tertiary">{ticketCode(t.id)}</span>
                  <Badge tone={TICKET_STATUS[t.status].tone} dot>
                    {TICKET_STATUS[t.status].label}
                  </Badge>
                </span>
                <span className="block font-medium break-words">{t.title}</span>
                <span className="block text-xs text-secondary">
                  {t.assignee ? `${t.assignee} phụ trách` : "Chưa có người nhận"} · gửi{" "}
                  {ago(t.created_at)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-secondary">Chưa có yêu cầu nào.</p>
      )}
    </section>
  );

  return (
    <>
      <Conversation path="/support" assistant="it" aside={mine} onTicket={reload} />
      {creating && (
        <TicketDialog
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            reload();
          }}
        />
      )}
    </>
  );
}
