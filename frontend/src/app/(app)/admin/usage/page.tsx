"use client";

import { Download } from "lucide-react";
import { type FormEvent, useState } from "react";
import { AdminPage } from "@/components/admin-page";
import { useApp } from "@/components/app-context";
import { PageTitle } from "@/components/page";
import {
  Bar,
  Button,
  Card,
  Dialog,
  DialogActions,
  Field,
  Loading,
  Notice,
  Table,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { number, tokens } from "@/lib/format";
import type { Usage } from "@/lib/types";

type Row = Usage["departments"][number];

const PURPOSES: Record<string, string> = {
  chat: "Hỏi tự do",
  documents: "Hỏi đáp tài liệu",
  indexing: "Đọc tài liệu mới (không tính hạn mức)",
};
const WARNING = 0.8;

export default function UsagePage() {
  return (
    <AdminPage href="/admin/usage" title="Mức sử dụng">
      <UsageView />
    </AdminPage>
  );
}

function UsageView() {
  const { me } = useApp();
  const { data, error, reload } = useApi<Usage>("/api/admin/usage");
  const [editing, setEditing] = useState<Row | null>(null);
  if (!data) return <Loading error={error} reload={reload} />;
  const admin = me.role === "admin";
  const now = new Date();
  const month = `${now.getMonth() + 1}/${now.getFullYear()}`;
  const most = Math.max(1, ...data.purposes.map((p) => p.tokens));

  return (
    <>
      <PageTitle
        title={`Mức sử dụng tháng ${month}`}
        actions={
          <Button
            icon={Download}
            onClick={() =>
              downloadCsv(`muc-su-dung-${month.replace("/", "-")}.csv`, [
                ["Phòng ban", "Câu hỏi", "Token đã dùng", "Hạn mức tháng", "Câu hỏi mỗi người, mỗi ngày"],
                ...data.departments.map((d) => [
                  d.name,
                  d.requests,
                  d.tokens,
                  d.monthly_token_quota,
                  d.daily_requests_per_user,
                ]),
              ])
            }
          >
            Xuất CSV
          </Button>
        }
      >
        Hạn mức đặt theo phòng ban, tính lại vào ngày đầu tháng.
      </PageTitle>
      <Table
        head={[
          "Phòng ban",
          "Câu hỏi",
          "Token đã dùng / hạn mức tháng",
          "Câu hỏi mỗi người, mỗi ngày",
          ...(admin ? [""] : []),
        ]}
      >
        {data.departments.map((d) => {
          const quota = d.monthly_token_quota;
          const used = quota === null ? 0 : quota ? d.tokens / quota : 1;
          return (
            <tr key={d.id}>
              <td className="font-medium">{d.name}</td>
              <td>{number(d.requests)}</td>
              <td className="w-2/5">
                {quota === null ? (
                  `${tokens(d.tokens)} · không giới hạn`
                ) : (
                  <Bar
                    label={`${tokens(d.tokens)} / ${tokens(quota)}`}
                    note={`${Math.round(used * 100)}%`}
                    value={used}
                    warning={used >= WARNING}
                  />
                )}
              </td>
              <td>
                {d.daily_requests_per_user === null
                  ? "Không giới hạn"
                  : number(d.daily_requests_per_user)}
              </td>
              {admin && (
                <td className="text-right">
                  <Button
                    variant="link"
                    aria-label={`Sửa hạn mức ${d.name}`}
                    onClick={() => setEditing(d)}
                  >
                    Sửa
                  </Button>
                </td>
              )}
            </tr>
          );
        })}
      </Table>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="space-y-4">
          <h2 className="font-sans text-base tracking-normal">Theo mục đích sử dụng</h2>
          {data.purposes.length ? (
            data.purposes.map((p) => (
              <Bar
                key={p.purpose}
                label={PURPOSES[p.purpose] ?? p.purpose}
                note={`${tokens(p.tokens)} token`}
                value={p.tokens / most}
              />
            ))
          ) : (
            <p className="text-secondary">Chưa có lượt dùng nào trong tháng.</p>
          )}
        </Card>
        <Card className="bg-canvas">
          <h2 className="font-sans text-base tracking-normal">Khi chạm hạn mức</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-secondary">
            <li>Từ {WARNING * 100}%: thanh chuyển màu cam và hiện ở trang Tổng quan.</li>
            <li>Hết hạn mức: nhân viên thấy thông báo và thời điểm dùng lại được.</li>
            <li>Mọi thay đổi hạn mức được ghi vào nhật ký.</li>
          </ul>
        </Card>
      </div>
      {editing && (
        <LimitsDialog
          department={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </>
  );
}

function LimitsDialog({
  department: d,
  onClose,
  onDone,
}: {
  department: Row;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, error, run } = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const limit = (name: string) => (form.get(name) === "" ? null : Number(form.get(name)));
    const body = {
      monthly_token_quota: limit("monthly"),
      daily_requests_per_user: limit("daily"),
    };
    if (await run(() => api(`/api/admin/departments/${d.id}`, { method: "PATCH", body }))) onDone();
  }
  return (
    <Dialog title={`Hạn mức của ${d.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label="Token mỗi tháng, cả phòng"
          name="monthly"
          type="number"
          min={0}
          max={1e12}
          defaultValue={d.monthly_token_quota ?? ""}
          placeholder="Không giới hạn"
          hint="Một câu hỏi tài liệu thường dùng 1.500 đến 2.500 token. Để trống nếu không giới hạn."
        />
        <Field
          label="Câu hỏi mỗi người, mỗi ngày"
          name="daily"
          type="number"
          min={0}
          max={100_000}
          defaultValue={d.daily_requests_per_user ?? ""}
          placeholder="Không giới hạn"
        />
        {error && <Notice>{error}</Notice>}
        <DialogActions>
          <Button onClick={onClose}>Hủy</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Lưu
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
