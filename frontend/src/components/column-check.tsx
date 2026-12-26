"use client";

import { type FormEvent, useState } from "react";
import { api, useAction } from "@/lib/api";
import { month as showMonth, number } from "@/lib/format";
import type { Column, ReportOptions, SheetDetail } from "@/lib/types";
import { PageTitle } from "./page";
import { Badge, Button, Card, Notice, SelectField, Table } from "./ui";

const TYPES: Record<Column["type"], string> = {
  amount: "Số tiền",
  date: "Ngày",
  category: "Nhóm",
  text: "Chữ",
  empty: "Trống",
};

/** First step of a report: shows how each column was read, and which ones to use. */
export function ColumnCheck({ sheet, onDone }: { sheet: SheetDetail; onDone: () => void }) {
  const { busy, error, run } = useAction();
  const [options, setOptions] = useState<ReportOptions>(
    sheet.report?.options ?? {
      amount: sheet.suggested.amount!,
      group: sheet.suggested.group ?? 0,
      date: sheet.suggested.date,
      description: sheet.suggested.description,
      month: sheet.months[0] ?? null,
    },
  );
  const of = (...types: Column["type"][]) => sheet.columns.filter((c) => types.includes(c.type));
  const bad = sheet.columns.filter((c) => c.bad_count);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = { ...options, month: options.date ? options.month : null };
    if (await run(() => api(`/api/sheets/${sheet.id}/report`, { method: "POST", body }))) onDone();
  }

  return (
    <>
      <PageTitle title="Kiểm tra cách hệ thống hiểu bảng tính">
        {number(sheet.row_count)} dòng dữ liệu{sheet.sheet && ` trong trang “${sheet.sheet}”`}.
        {sheet.sheet_count > 1 &&
          ` File có ${sheet.sheet_count} trang, chỉ trang này được phân tích.`}
      </PageTitle>
      <Table head={["Cột", "Hiểu là", "Ví dụ", "Kiểm tra"]}>
        {sheet.columns.map((c) => (
          <tr key={c.index}>
            <td className="font-medium">{c.name}</td>
            <td>
              <Badge tone={c.type === "amount" || c.type === "date" ? "brand" : "neutral"}>
                {TYPES[c.type]}
              </Badge>
              {c.type === "category" && (
                <span className="ml-2 text-xs text-secondary">{c.distinct} giá trị</span>
              )}
            </td>
            <td className="max-w-80 truncate text-secondary">{c.example || "–"}</td>
            <td>
              {c.bad_count ? (
                <Badge tone="warning">{number(c.bad_count)} dòng cần xem</Badge>
              ) : (
                <Badge tone="success">Ổn</Badge>
              )}
            </td>
          </tr>
        ))}
      </Table>
      {bad.length > 0 && (
        <Notice tone="warning" title="Có dòng thiếu hoặc sai kiểu dữ liệu">
          <ul>
            {bad.map((c) => (
              <li key={c.index}>
                Cột “{c.name}”: dòng {c.bad_rows.slice(0, 10).join(", ")}
                {c.bad_count > 10 && ` và ${number(c.bad_count - 10)} dòng khác`}
              </li>
            ))}
          </ul>
          <p>Các dòng này không được cộng vào báo cáo và sẽ được liệt kê riêng.</p>
        </Notice>
      )}
      <Card>
        <form onSubmit={submit} className="space-y-5">
          <h2 className="font-sans text-base tracking-normal">Báo cáo cần gì</h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <SelectField
              label="Cộng theo cột"
              value={options.amount}
              onChange={(e) => setOptions({ ...options, amount: Number(e.target.value) })}
            >
              <Choices columns={of("amount")} />
            </SelectField>
            <SelectField
              label="Chia theo"
              value={options.group || ""}
              required
              onChange={(e) => setOptions({ ...options, group: Number(e.target.value) })}
            >
              {!options.group && <option value="">Chọn cột</option>}
              <Choices columns={of("category", "text")} />
            </SelectField>
            <SelectField
              label="Nội dung từng khoản"
              value={options.description ?? ""}
              onChange={(e) =>
                setOptions({ ...options, description: Number(e.target.value) || null })
              }
            >
              <option value="">Không có</option>
              <Choices columns={of("category", "text")} />
            </SelectField>
            {of("date").length > 0 && (
              <SelectField
                label="Cột ngày"
                value={options.date ?? ""}
                onChange={(e) => setOptions({ ...options, date: Number(e.target.value) || null })}
              >
                <option value="">Không dùng</option>
                <Choices columns={of("date")} />
              </SelectField>
            )}
            {options.date !== null && (
              <SelectField
                label="Kỳ báo cáo"
                hint="Chọn một tháng để so với tháng liền trước trong cùng file."
                value={options.month ?? ""}
                onChange={(e) => setOptions({ ...options, month: e.target.value || null })}
              >
                <option value="">Cả file</option>
                {sheet.months.map((m) => (
                  <option key={m} value={m}>
                    Tháng {showMonth(m)}
                  </option>
                ))}
              </SelectField>
            )}
          </div>
          {error && <Notice>{error}</Notice>}
          <Button type="submit" variant="primary" busy={busy}>
            Lập báo cáo
          </Button>
        </form>
      </Card>
    </>
  );
}

function Choices({ columns }: { columns: Column[] }) {
  return columns.map((c) => (
    <option key={c.index} value={c.index}>
      {c.name}
    </option>
  ));
}
