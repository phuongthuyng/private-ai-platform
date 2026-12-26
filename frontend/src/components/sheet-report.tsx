"use client";

import {
  Banknote,
  CircleAlert,
  Download,
  ListChecks,
  Save,
  Settings2,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { api, useAction, useApi } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { money, month as showMonth, number } from "@/lib/format";
import type { Finding, Report, ReportRow, SheetDetail } from "@/lib/types";
import { PageTitle } from "./page";
import {
  Badge,
  Button,
  Card,
  Confirm,
  Dialog,
  Loading,
  Notice,
  Stat,
  Table,
} from "./ui";

const REASONS: Record<string, string> = {
  no_amount: "Không có số tiền",
  bad_amount: "Số tiền không đọc được",
  no_date: "Không có ngày",
  bad_date: "Ngày không đọc được",
  total_row: "Dòng tổng cộng, bỏ qua để không tính lặp",
};
const CHART_GROUPS = 10;

interface Rows {
  title: string;
  query: string;
}

const signed = (value: number) => `${value > 0 ? "+" : ""}${number(value)}%`;

export function SheetReport({
  sheet,
  report: r,
  reload,
  onChoose,
}: {
  sheet: SheetDetail;
  report: Report;
  reload: () => void;
  onChoose: () => void;
}) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [rows, setRows] = useState<Rows | null>(null);
  const [deleting, setDeleting] = useState(false);
  const path = `/api/sheets/${sheet.id}`;
  const left = r.skipped.filter((s) => s.reason !== "total_row").length;
  const period = r.options.month ? ` tháng ${showMonth(r.options.month)}` : "";
  const openGroup = (name: string) =>
    setRows({ title: name, query: `group=${encodeURIComponent(name)}` });
  const openRow = (row: number) => setRows({ title: `Dòng ${row}`, query: `row=${row}` });

  async function save() {
    const body = { saved: !sheet.saved };
    if (await run(() => api(path, { method: "PATCH", body }))) reload();
  }

  return (
    <>
      <PageTitle
        title={`${r.amount_name}${period} theo ${r.group_name}`}
        actions={
          <>
            <Button icon={Settings2} onClick={onChoose}>
              Đổi cột, kỳ
            </Button>
            <a
              href={`${path}/export`}
              className="flex min-h-9 items-center gap-2 rounded-md border border-strong px-4 font-medium hover:bg-canvas"
            >
              <Download size={16} aria-hidden /> Xuất Excel
            </a>
            <Button
              variant={sheet.saved ? "secondary" : "primary"}
              icon={Save}
              busy={busy}
              onClick={() => void save()}
            >
              {sheet.saved ? "Bỏ lưu" : "Lưu báo cáo"}
            </Button>
          </>
        }
      >
        Mọi con số do hệ thống cộng từ file.{" "}
        {sheet.saved ? "Báo cáo đã lưu." : "Chưa lưu thì tự xóa sau một ngày."}
      </PageTitle>
      {error && <Notice>{error}</Notice>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <Stat
          label={`Tổng ${r.amount_name.toLowerCase()}`}
          value={money(r.total)}
          icon={Banknote}
        />
        <Stat
          label="So với tháng trước"
          value={r.change_percent === null ? "–" : signed(r.change_percent)}
          note={
            r.previous_total === null
              ? "Không có dữ liệu tháng trước trong file"
              : `Tháng ${showMonth(r.previous_month!)}: ${money(r.previous_total)}`
          }
          icon={TrendingUp}
        />
        <Stat label="Dòng đã tính" value={number(r.counted)} icon={ListChecks} />
        <Stat
          label="Dòng không tính được"
          value={number(left)}
          note={left ? "Xem danh sách ở cuối trang" : "Không có"}
          icon={CircleAlert}
        />
      </div>
      <div className="grid gap-4 xl:grid-cols-5">
        <Groups report={r} onOpen={openGroup} />
        <Comments
          sheet={sheet}
          report={r}
          onOpen={(f) => (f.group ? openGroup(f.group) : f.row && openRow(f.row))}
        />
      </div>
      {r.unusual.length > 0 && (
        <Items
          title="Khoản cao bất thường"
          note="Lớn hơn 3 lần mức thường gặp của nhóm."
          rows={r.unusual}
          report={r}
          onOpen={openRow}
        />
      )}
      <Items title="Các khoản lớn nhất" rows={r.top} report={r} onOpen={openRow} />
      <Ask path={path} />
      {r.skipped.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-sans text-base tracking-normal">Dòng không được tính</h2>
          <Table head={["Dòng", "Nội dung", "Lý do", "Giá trị trong file"]}>
            {r.skipped.map((s) => (
              <tr key={s.row}>
                <td className="font-mono text-xs">{s.row}</td>
                <td>{s.description || "–"}</td>
                <td>{REASONS[s.reason]}</td>
                <td className="text-secondary">{s.value || "(trống)"}</td>
              </tr>
            ))}
          </Table>
        </section>
      )}
      <Button variant="link" icon={Trash2} onClick={() => setDeleting(true)}>
        Xóa file và báo cáo
      </Button>
      {rows && <SourceRows path={path} {...rows} onClose={() => setRows(null)} />}
      {deleting && (
        <Confirm
          title="Xóa file và báo cáo?"
          action="Xóa"
          busy={busy}
          error={error}
          onConfirm={() =>
            void run(() => api(path, { method: "DELETE" })).then(
              (done) => done && router.replace("/sheets"),
            )
          }
          onClose={() => setDeleting(false)}
        >
          “{sheet.name}” sẽ bị xóa khỏi hệ thống. File trên máy không bị ảnh hưởng.
        </Confirm>
      )}
    </>
  );
}

/** Two bars a group: this month in color, the month before in grey for comparison. */
function Groups({ report: r, onOpen }: { report: Report; onOpen: (name: string) => void }) {
  const [all, setAll] = useState(false);
  const compare = r.previous_month !== null;
  const shown = all ? r.groups : r.groups.slice(0, CHART_GROUPS);
  const most = Math.max(1, ...r.groups.flatMap((g) => [g.amount, g.previous ?? 0]));
  const width = (value: number) => ({ width: `${Math.max(0, (value / most) * 100)}%` });
  return (
    <Card className="space-y-4 xl:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-sans text-base tracking-normal">Theo {r.group_name}</h2>
        {compare && (
          <p className="flex gap-4 text-xs text-secondary">
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-sm bg-brand" />
              Tháng {showMonth(r.options.month!)}
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-sm bg-[#a9b5a5]" />
              Tháng {showMonth(r.previous_month!)}
            </span>
          </p>
        )}
      </div>
      <ul className="space-y-1">
        {shown.map((g) => (
          <li key={g.name}>
            <button
              type="button"
              onClick={() => onOpen(g.name)}
              title={`Xem ${g.rows} dòng của ${g.name}`}
              className="w-full space-y-1.5 rounded-md p-2 text-left hover:bg-canvas"
            >
              <span className="flex flex-wrap justify-between gap-x-3">
                <span className="font-medium">{g.name}</span>
                <span className="font-mono text-xs leading-5.5">
                  {money(g.amount)}
                  <span className="text-secondary">
                    {g.share !== null && ` · ${number(g.share)}%`}
                    {g.change_percent !== null && ` · ${signed(g.change_percent)}`}
                    {compare && g.previous === 0 && " · mới"}
                  </span>
                </span>
              </span>
              <span aria-hidden className="block space-y-0.5">
                <span className="block h-2.5 rounded-r-sm bg-brand" style={width(g.amount)} />
                {g.previous !== null && (
                  <span
                    className="block h-1.5 rounded-r-sm bg-[#a9b5a5]"
                    style={width(g.previous)}
                  />
                )}
              </span>
              {g.previous !== null && (
                <span className="sr-only">Tháng trước {money(g.previous)}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {r.groups.length > CHART_GROUPS && (
        <Button variant="link" onClick={() => setAll(!all)}>
          {all ? "Thu gọn" : `Xem thêm ${r.groups.length - CHART_GROUPS} nhóm`}
        </Button>
      )}
    </Card>
  );
}

function Comments({
  sheet,
  report,
  onOpen,
}: {
  sheet: SheetDetail;
  report: Report;
  onOpen: (finding: Finding) => void;
}) {
  const [summary, setSummary] = useState(sheet.summary);
  const [error, setError] = useState<string | null>(null);
  const missing = sheet.summary === null;

  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    api<{ text: string | null }>(`/api/sheets/${sheet.id}/summary`, {
      method: "POST",
      signal: controller.signal,
    }).then(setSummary, (e: unknown) => {
      if (!controller.signal.aborted) setError(errorText(e));
    });
    return () => controller.abort();
  }, [sheet.id, missing]);

  return (
    <Card className="space-y-4 xl:col-span-2">
      <h2 className="font-sans text-base tracking-normal">Nhận xét</h2>
      <div className="space-y-2 rounded-md bg-ai-subtle p-4">
        <p className="flex items-center gap-2 text-xs font-medium text-brand">
          <Sparkles size={14} aria-hidden /> AI tóm tắt
        </p>
        {summary?.text ? (
          <p>{summary.text}</p>
        ) : summary ? (
          <p className="text-secondary">
            Câu tóm tắt của AI không khớp với kết quả tính nên không được hiển thị.
          </p>
        ) : error ? (
          <p className="text-secondary">{error}</p>
        ) : (
          <p role="status" className="animate-pulse text-success">
            Đang viết, có thể mất đến một phút…
          </p>
        )}
      </div>
      <ul className="space-y-3">
        {report.facts.map((f) => (
          <li key={f.id} className="border-t pt-3">
            <p>{f.text}</p>
            {(f.group || f.row) && (
              <Button variant="link" onClick={() => onOpen(f)} className="min-h-0! text-xs">
                Xem dòng gốc
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-tertiary">Các nhận xét do hệ thống lập từ kết quả tính.</p>
    </Card>
  );
}

function Items({
  title,
  note,
  rows,
  report,
  onOpen,
}: {
  title: string;
  note?: string;
  rows: ReportRow[];
  report: Report;
  onOpen: (row: number) => void;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-sans text-base tracking-normal">{title}</h2>
        {note && <p className="text-xs text-secondary">{note}</p>}
      </div>
      <Table head={["Dòng", "Nội dung", report.group_name, "Ngày", report.amount_name]}>
        {rows.map((r) => (
          <tr key={r.row}>
            <td>
              <Button variant="link" onClick={() => onOpen(r.row)} className="min-h-0!">
                {r.row}
              </Button>
            </td>
            <td className="font-medium">{r.description || "–"}</td>
            <td>{r.group}</td>
            <td>{r.date || "–"}</td>
            <td className="font-mono whitespace-nowrap">
              {money(r.amount)}{" "}
              {r.times && <Badge tone="warning">gấp {number(r.times)} lần</Badge>}
            </td>
          </tr>
        ))}
      </Table>
    </section>
  );
}

function Ask({ path }: { path: string }) {
  const { busy, error, run } = useAction();
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<{
    question: string;
    answer: string | null;
    basis: string[];
  } | null>(null);

  async function ask(event: FormEvent) {
    event.preventDefault();
    setResult(null);
    await run(async () => {
      const body = { question };
      const reply = await api<{ answer: string | null; basis: string[] }>(`${path}/ask`, {
        method: "POST",
        body,
      });
      setResult({ question, ...reply });
      setQuestion("");
    });
  }

  return (
    <Card className="space-y-4">
      <h2 className="font-sans text-base tracking-normal">Hỏi thêm về báo cáo này</h2>
      <form onSubmit={ask} className="flex flex-wrap gap-2">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={500}
          required
          aria-label="Câu hỏi về báo cáo"
          placeholder="Ví dụ: Phòng nào chi nhiều nhất?"
          className="min-w-60 flex-1 rounded-md border border-strong px-3 py-2 placeholder:text-tertiary"
        />
        <Button type="submit" variant="primary" busy={busy} disabled={!question.trim()}>
          {busy ? "Đang trả lời…" : "Hỏi"}
        </Button>
      </form>
      {error && <Notice>{error}</Notice>}
      {result && (
        <div role="status" className="space-y-2">
          <p className="text-secondary">{result.question}</p>
          {result.answer ? (
            <p className="text-base">{result.answer}</p>
          ) : (
            <Notice tone="warning">
              Câu trả lời của AI có con số không nằm trong báo cáo nên không được hiển thị. Hãy hỏi
              cụ thể hơn.
            </Notice>
          )}
          {result.basis.length > 0 && (
            <div className="rounded-md bg-canvas p-3 text-xs">
              <p className="font-medium">Số liệu trong báo cáo để đối chiếu</p>
              <ul className="text-secondary">
                {result.basis.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function SourceRows({
  path,
  title,
  query,
  onClose,
}: Rows & { path: string; onClose: () => void }) {
  const { data, error, reload } = useApi<{
    columns: string[];
    count: number;
    rows: (string | number)[][];
  }>(`${path}/rows?${query}`);
  return (
    <Dialog title={title} onClose={onClose} className="max-w-5xl">
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        <div className="space-y-3">
          <p className="text-secondary">
            {number(data.count)} dòng trong file
            {data.rows.length < data.count && `, hiện ${data.rows.length} dòng đầu`}.
          </p>
          <div className="max-h-[60vh] overflow-y-auto">
            <Table head={["Dòng", ...data.columns]}>
              {data.rows.map((cells) => (
                <tr key={cells[0]}>
                  {cells.map((cell, i) => (
                    <td key={i}>{cell}</td>
                  ))}
                </tr>
              ))}
            </Table>
          </div>
        </div>
      )}
    </Dialog>
  );
}
