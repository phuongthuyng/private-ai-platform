"use client";

import { Download, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileDrop, useUpload } from "@/components/file-drop";
import { Page, PageTitle } from "@/components/page";
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  Empty,
  Loading,
  Notice,
  Pills,
  Select,
  Table,
} from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { fileError } from "@/lib/errors";
import { day, money, month as showMonth } from "@/lib/format";
import { problemText, STATES } from "@/lib/invoices";
import type { Invoice } from "@/lib/types";

const POLL_MS = 4_000;
const MONTHS = 12;
type Filter = "all" | Invoice["state"];

function lastMonths(): string[] {
  const now = new Date();
  return Array.from({ length: MONTHS }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}

export default function InvoicesPage() {
  const [month, setMonth] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [uploading, setUploading] = useState(false);
  const [polling, setPolling] = useState(false);
  const { data, error, reload } = useApi<Invoice[]>(
    month ? `/api/invoices?month=${month}` : "/api/invoices",
    polling ? POLL_MS : undefined,
  );
  const invoices = data ?? [];
  const reading = invoices.some((i) => i.state === "reading");
  if (data && polling !== reading) setPolling(reading);

  const states = (Object.keys(STATES) as Invoice["state"][]).filter((s) =>
    invoices.some((i) => i.state === s),
  );
  const current = filter === "all" || states.includes(filter) ? filter : "all";
  const shown = invoices.filter((i) => current === "all" || i.state === current);
  const approved = invoices.filter((i) => i.state === "approved");

  return (
    <Page title="Hóa đơn">
      <PageTitle
        title={
          data
            ? month
              ? `${invoices.length} hóa đơn trong tháng ${showMonth(month)}`
              : `${invoices.length} hóa đơn cần xử lý`
            : "Hóa đơn"
        }
        actions={
          <>
            {approved.length > 0 && (
              <a
                href={`/api/invoices/export?month=${month}`}
                className="flex min-h-9 items-center gap-2 rounded-md border border-strong px-4 font-medium hover:bg-canvas"
              >
                <Download size={16} aria-hidden /> Xuất Excel ({approved.length} đã duyệt)
              </a>
            )}
            <Button variant="primary" icon={Upload} onClick={() => setUploading(true)}>
              Tải hóa đơn lên
            </Button>
          </>
        }
      >
        AI đọc thông tin, người duyệt kiểm tra lại. Chọn tháng để xem hóa đơn đã duyệt và xuất Excel.
      </PageTitle>
      <div className="flex flex-wrap items-center gap-3">
        <Select
          aria-label="Tháng"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="w-56"
        >
          <option value="">Cần xử lý, mọi tháng</option>
          {lastMonths().map((m) => (
            <option key={m} value={m}>
              Tháng {showMonth(m)}
            </option>
          ))}
        </Select>
        {states.length > 1 && (
          <Pills
            label="Lọc theo trạng thái"
            value={current}
            onChange={setFilter}
            items={[
              { id: "all", label: "Tất cả", count: invoices.length },
              ...states.map((id) => ({
                id,
                label: STATES[id].label,
                count: invoices.filter((i) => i.state === id).length,
              })),
            ]}
          />
        )}
      </div>
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        <>
          {!!error && <Notice>Không cập nhật được danh sách, đang hiện dữ liệu cũ.</Notice>}
          {shown.length ? (
            <Invoices invoices={shown} />
          ) : (
            <Empty title={month ? "Không có hóa đơn trong tháng này" : "Không có hóa đơn chờ xử lý"}>
              Tải lên hóa đơn PDF hoặc ảnh chụp để bắt đầu.
            </Empty>
          )}
        </>
      )}
      {uploading && <UploadInvoices onClose={() => setUploading(false)} onDone={reload} />}
    </Page>
  );
}

function Invoices({ invoices }: { invoices: Invoice[] }) {
  const router = useRouter();
  return (
    <Table head={["Nhà cung cấp", "Số hóa đơn", "Ngày", "Tổng tiền", "Trạng thái"]}>
      {invoices.map((i) => {
        const href = `/invoices/view?id=${i.id}`;
        return (
          <tr
            key={i.id}
            onClick={() => router.push(href)}
            className="cursor-pointer hover:bg-canvas"
          >
            <td>
              <Link
                href={href}
                onClick={(e) => e.stopPropagation()}
                className="font-medium hover:underline"
              >
                {i.supplier ?? i.name}
              </Link>
              {i.supplier && <span className="block text-xs text-secondary">{i.name}</span>}
            </td>
            <td className="font-mono text-xs">{i.number ?? "–"}</td>
            <td>{i.invoice_date ? day(i.invoice_date) : "–"}</td>
            <td className="text-right font-mono">{i.total === null ? "–" : money(i.total)}</td>
            <td>
              <Badge tone={STATES[i.state].tone} dot>
                {STATES[i.state].label}
              </Badge>
              <span className="mt-1 block text-xs text-secondary">
                {i.state === "failed"
                  ? fileError(i.job_error)
                  : i.state === "returned"
                    ? i.return_reason
                    : i.problems.map((p) => problemText(p, i)).join(". ")}
              </span>
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

function UploadInvoices({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const upload = useUpload((file) => {
    const body = new FormData();
    body.set("file", file);
    return api("/api/invoices", { method: "POST", body });
  });
  async function send() {
    const complete = await upload.run();
    onDone();
    if (complete) onClose();
  }
  return (
    <Dialog title="Tải hóa đơn lên" onClose={onClose}>
      <div className="space-y-5">
        <p className="text-secondary">
          Mỗi file là một hóa đơn, tối đa 5 trang. Trên máy chủ không có GPU, mỗi hóa đơn mất
          khoảng 1 đến 2 phút để đọc.
        </p>
        <FileDrop upload={upload} accept=".pdf,.jpg,.jpeg,.png" />
        <DialogActions>
          <Button onClick={onClose}>Đóng</Button>
          <Button
            variant="primary"
            icon={Upload}
            busy={upload.busy}
            disabled={!upload.remaining.length}
            onClick={() => void send()}
          >
            Tải lên
          </Button>
        </DialogActions>
      </div>
    </Dialog>
  );
}
