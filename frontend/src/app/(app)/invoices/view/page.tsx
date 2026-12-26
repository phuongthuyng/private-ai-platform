"use client";

import { CircleCheck, Download, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Page } from "@/components/page";
import {
  Badge,
  Button,
  Confirm,
  Dialog,
  DialogActions,
  Empty,
  Field,
  Loading,
  Notice,
  Pills,
  TextField,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { markNumbers } from "@/lib/chat";
import { fileError } from "@/lib/errors";
import { dateTime, money, parseMoney } from "@/lib/format";
import { FIELD_NAMES, isWarningOnly, problemText, STATES } from "@/lib/invoices";
import type { Invoice, InvoiceValues } from "@/lib/types";

const POLL_MS = 3_000;
const FIELDS = Object.keys(FIELD_NAMES) as (keyof InvoiceValues)[];
const AMOUNTS: (keyof InvoiceValues)[] = ["subtotal", "vat", "total"];

export default function InvoicePage() {
  const id = Number(useSearchParams().get("id"));
  const [polling, setPolling] = useState(false);
  const { data, error, reload } = useApi<Invoice>(
    `/api/invoices/${id}`,
    polling ? POLL_MS : undefined,
  );
  if (data && polling !== (data.state === "reading")) setPolling(data.state === "reading");

  if (!data) {
    return (
      <Page title="Hóa đơn">
        <Loading error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page title={data.name} plain>
      <div className="flex min-h-0 flex-1 max-lg:flex-col max-lg:overflow-y-auto">
        <div className="min-w-0 flex-1 space-y-4 bg-canvas p-4 sm:p-8 lg:overflow-y-auto">
          {data.pages > 0 ? (
            <Original key={data.id} invoice={data} />
          ) : (
            <Empty title={data.state === "failed" ? "Không đọc được file" : "Đang đọc hóa đơn"}>
              {data.state === "failed"
                ? `${fileError(data.job_error)}. Vẫn nhập tay được ở bên cạnh.`
                : "Khoảng 1 đến 2 phút trên máy chủ không có GPU. Có thể rời trang này."}
            </Empty>
          )}
        </div>
        <aside className="w-full shrink-0 space-y-5 p-4 sm:p-6 lg:w-105 lg:overflow-y-auto lg:border-l">
          <Review invoice={data} reload={reload} />
        </aside>
      </div>
    </Page>
  );
}

function Original({ invoice }: { invoice: Invoice }) {
  const [view, setView] = useState<"picture" | "text">("picture");
  const values = [
    invoice.tax_code,
    invoice.number,
    ...AMOUNTS.map((f) => (invoice[f] === null ? "" : money(Number(invoice[f])))),
  ].join(" ");
  return (
    <>
      <Pills
        label="Cách xem"
        value={view}
        onChange={setView}
        items={[
          { id: "picture", label: "Hóa đơn gốc" },
          { id: "text", label: "Chữ hệ thống đọc được" },
        ]}
      />
      {view === "picture" ? (
        Array.from({ length: invoice.pages }, (_, i) => (
          // The picture needs the session cookie, which the image optimizer does not send.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={i}
            src={`/api/invoices/${invoice.id}/pages/${i + 1}`}
            alt={`Trang ${i + 1} của hóa đơn ${invoice.name}`}
            className="mx-auto w-full max-w-200 rounded-sm bg-surface shadow-md"
          />
        ))
      ) : (
        <pre className="mx-auto max-w-200 rounded-sm bg-surface p-6 font-sans whitespace-pre-wrap shadow-md">
          {markNumbers(invoice.text ?? "", values).map((part, i) =>
            part.marked ? (
              <mark key={i} className="rounded-sm bg-accent/70 font-semibold">
                {part.text}
              </mark>
            ) : (
              part.text
            ),
          )}
        </pre>
      )}
    </>
  );
}

const shown = (invoice: Invoice, field: keyof InvoiceValues): string => {
  const value = invoice[field];
  if (value === null) return "";
  return typeof value === "number" ? money(value) : value;
};

function Review({ invoice: i, reload }: { invoice: Invoice; reload: () => void }) {
  const router = useRouter();
  const { busy, error, run, clearError } = useAction();
  const [edits, setEdits] = useState<Partial<Record<keyof InvoiceValues, string>>>({});
  const [open, setOpen] = useState<"return" | "delete" | null>(null);
  const path = `/api/invoices/${i.id}`;
  const locked = i.state === "approved" || i.state === "reading";
  const changed = FIELDS.filter((f) => edits[f] !== undefined && edits[f] !== shown(i, f));
  const invalid = changed.filter(
    (f) => AMOUNTS.includes(f) && edits[f]!.trim() && Number.isNaN(parseMoney(edits[f]!)),
  );
  const blocking = i.problems.filter((p) => !isWarningOnly(p));
  const read = i.state !== "reading" && i.state !== "failed";

  async function save(event: FormEvent) {
    event.preventDefault();
    const body = Object.fromEntries(
      changed.map((f) => {
        const text = edits[f]!.trim();
        return [f, text === "" ? null : AMOUNTS.includes(f) ? parseMoney(text) : text];
      }),
    );
    if (await run(() => api(path, { method: "PATCH", body }))) {
      setEdits({});
      reload();
    }
  }
  async function act(action: "approve" | "retry") {
    if (await run(() => api(`${path}/${action}`, { method: "POST" }))) {
      setEdits({});
      reload();
    }
  }
  async function sendBack(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (await run(() => api(`${path}/return`, { method: "POST", body }))) {
      setOpen(null);
      reload();
    }
  }

  return (
    <>
      <div className="space-y-2">
        <h1 className="text-xl leading-7 break-words">{i.supplier ?? i.name}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATES[i.state].tone} dot>
            {STATES[i.state].label}
          </Badge>
          {read && (
            <span className="text-xs text-secondary">
              {i.found.length}/{FIELDS.length} trường tìm thấy trên hóa đơn
            </span>
          )}
        </div>
      </div>
      {i.state === "returned" && (
        <Notice tone="warning" title={`${i.reviewed_by_name} trả lại`}>
          {i.return_reason}. Sửa và lưu lại thì hóa đơn quay về chờ duyệt.
        </Notice>
      )}
      {i.state === "approved" && (
        <p className="flex items-center gap-2 text-success">
          <CircleCheck size={18} aria-hidden className="shrink-0" /> {i.reviewed_by_name} duyệt lúc{" "}
          {dateTime(i.reviewed_at!)}
        </p>
      )}
      {i.state === "failed" && <Notice title={fileError(i.job_error)} />}
      {read && i.problems.length > 0 ? (
        <Notice tone={blocking.length ? "danger" : "warning"}>
          <ul>
            {i.problems.map((p) => (
              <li key={p}>{problemText(p, i)}</li>
            ))}
          </ul>
        </Notice>
      ) : (
        read &&
        i.subtotal !== null &&
        i.vat !== null && (
          <p className="flex items-center gap-2 rounded-md bg-success-subtle px-4 py-3 text-success">
            <CircleCheck size={18} aria-hidden className="shrink-0" />
            Số tiền khớp: {money(i.subtotal)} + {money(i.vat)} = {money(i.total!)}
          </p>
        )
      )}
      <form onSubmit={save} className="space-y-4">
        {FIELDS.map((f) => (
          <Field
            key={f}
            label={FIELD_NAMES[f]}
            type={f === "invoice_date" ? "date" : "text"}
            inputMode={AMOUNTS.includes(f) ? "decimal" : undefined}
            value={edits[f] ?? shown(i, f)}
            disabled={locked || busy}
            maxLength={200}
            aria-invalid={invalid.includes(f)}
            onChange={(e) => setEdits({ ...edits, [f]: e.target.value })}
            hint={
              invalid.includes(f)
                ? "Nhập số tiền, ví dụ 1.250.000"
                : i.state === "reading"
                  ? undefined
                  : i.found.includes(f) && !changed.includes(f)
                    ? "Có trên hóa đơn"
                    : edits[f] || i[f] !== null
                      ? "Nhập tay, không thấy trên hóa đơn"
                      : "Không tìm thấy trên hóa đơn"
            }
          />
        ))}
        {error && !open && <Notice>{error}</Notice>}
        {changed.length > 0 && (
          <div className="flex gap-2">
            <Button
              type="submit"
              variant="primary"
              busy={busy}
              disabled={invalid.length > 0}
              className="flex-1"
            >
              Lưu thay đổi
            </Button>
            <Button onClick={() => setEdits({})}>Bỏ</Button>
          </div>
        )}
      </form>
      <div className="space-y-2 border-t pt-5">
        {!locked && read && (
          <Button
            variant={changed.length ? "secondary" : "primary"}
            icon={CircleCheck}
            busy={busy}
            disabled={changed.length > 0 || blocking.length > 0 || i.state === "returned"}
            onClick={() => void act("approve")}
            className="w-full"
          >
            Duyệt hóa đơn
          </Button>
        )}
        {!locked && i.state !== "returned" && (
          <Button
            icon={Undo2}
            onClick={() => {
              clearError();
              setOpen("return");
            }}
            className="w-full"
          >
            Trả lại
          </Button>
        )}
        <a
          href={`${path}/file`}
          className="flex min-h-9 items-center justify-center gap-2 rounded-md border border-strong font-medium hover:bg-canvas"
        >
          <Download size={16} aria-hidden /> Tải file gốc
        </a>
        {!locked && (
          <>
            <Button
              icon={RefreshCw}
              busy={busy}
              onClick={() => void act("retry")}
              className="w-full"
            >
              Đọc lại từ đầu
            </Button>
            <Button
              icon={Trash2}
              onClick={() => {
                clearError();
                setOpen("delete");
              }}
              className="w-full text-danger"
            >
              Xóa hóa đơn
            </Button>
          </>
        )}
      </div>
      {open === "return" && (
        <Dialog title="Trả lại hóa đơn" onClose={() => setOpen(null)}>
          <form onSubmit={sendBack} className="space-y-4">
            <TextField
              name="reason"
              label="Lý do"
              maxLength={500}
              required
              placeholder="Ví dụ: sai mã số thuế, cần nhà cung cấp xuất lại"
            />
            {error && <Notice>{error}</Notice>}
            <DialogActions>
              <Button onClick={() => setOpen(null)}>Hủy</Button>
              <Button type="submit" variant="primary" busy={busy}>
                Trả lại
              </Button>
            </DialogActions>
          </form>
        </Dialog>
      )}
      {open === "delete" && (
        <Confirm
          title="Xóa hóa đơn?"
          action="Xóa"
          busy={busy}
          error={error}
          onConfirm={() =>
            void run(() => api(path, { method: "DELETE" })).then(
              (done) => done && router.replace("/invoices"),
            )
          }
          onClose={() => setOpen(null)}
        >
          “{i.name}” và thông tin đã đọc sẽ bị xóa vĩnh viễn.
        </Confirm>
      )}
    </>
  );
}
