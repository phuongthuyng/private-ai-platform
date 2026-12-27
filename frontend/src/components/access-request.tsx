"use client";

import { Send, Sparkles } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, useAction, useApi } from "@/lib/api";
import type { TicketDetail, Workflow } from "@/lib/types";
import { WORKFLOW_STATUS } from "@/lib/workflows";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogActions,
  Loading,
  Notice,
  SelectField,
  TextField,
} from "./ui";

const POLL_MS = 10_000;
const DAYS = [30, 90, 180, 365];
const CLOSED: Workflow["status"][] = ["done", "rejected", "stopped"];

/** Lets the helpdesk ask a department's manager to open its documents to the sender. */
export function AccessRequest({ ticket, reload }: { ticket: TicketDetail; reload: () => void }) {
  const path = `/api/tickets/${ticket.id}/access`;
  const latest = useApi<{
    id: number;
    status: Workflow["status"];
    department: string;
    note: string | null;
  } | null>(path, POLL_MS);
  const [asking, setAsking] = useState(false);
  const suggested = ticket.ai?.access_department_id;
  const request = latest.data;
  if (latest.data === undefined) return null;
  const open = request && !CLOSED.includes(request.status);
  const wanted = suggested || ticket.category === "access" || ticket.ai?.category === "access";
  if (!request && (!wanted || ticket.status === "done")) return null;

  return (
    <Card className="space-y-3">
      <p className="flex items-center gap-2 font-medium">
        {suggested && !request && <Sparkles size={16} aria-hidden className="text-brand" />}
        Quyền đọc tài liệu
      </p>
      {request ? (
        <>
          <p>Tài liệu {request.department}</p>
          <Badge tone={WORKFLOW_STATUS[request.status].tone} dot>
            {request.status === "done" ? "Đã cấp" : WORKFLOW_STATUS[request.status].label}
          </Badge>
          {request.note && <p className="text-secondary">{request.note}</p>}
        </>
      ) : (
        <p className="text-secondary">
          {suggested
            ? "AI thấy người gửi cần đọc tài liệu của phòng khác. Trưởng phòng đó quyết định."
            : "Trưởng phòng giữ tài liệu là người quyết định."}
        </p>
      )}
      {!open && ticket.status !== "done" && (
        <Button icon={Send} onClick={() => setAsking(true)}>
          Gửi đề nghị cấp quyền
        </Button>
      )}
      {asking && (
        <AskDialog
          path={path}
          suggested={suggested}
          reason={ticket.title}
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            latest.reload();
            reload();
          }}
        />
      )}
    </Card>
  );
}

function AskDialog({
  path,
  suggested,
  reason,
  onClose,
  onDone,
}: {
  path: string;
  suggested?: number;
  reason: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const departments = useApi<{ id: number; name: string }[]>("/api/workflows/departments");
  const { busy, error, run } = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      department_id: Number(form.get("department_id")),
      days: Number(form.get("days")),
      reason: form.get("reason"),
    };
    if (await run(() => api(path, { method: "POST", body }))) onDone();
  }

  return (
    <Dialog title="Đề nghị cấp quyền đọc tài liệu" onClose={onClose}>
      {!departments.data ? (
        <Loading error={departments.error} reload={departments.reload} />
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <SelectField
            name="department_id"
            label="Tài liệu của phòng"
            defaultValue={suggested ?? ""}
            required
          >
            <option value="" disabled>
              Chọn phòng ban
            </option>
            {departments.data.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <SelectField name="days" label="Thời hạn" defaultValue={90}>
            {DAYS.map((days) => (
              <option key={days} value={days}>
                {days} ngày
              </option>
            ))}
          </SelectField>
          <TextField
            name="reason"
            label="Lý do"
            hint="Trưởng phòng đọc phần này, không xem được yêu cầu gốc."
            defaultValue={reason}
            maxLength={500}
            rows={2}
            required
          />
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button onClick={onClose}>Hủy</Button>
            <Button type="submit" variant="primary" busy={busy}>
              Gửi trưởng phòng duyệt
            </Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}
