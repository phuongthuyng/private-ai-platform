"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { AdminPage } from "@/components/admin-page";
import { PageTitle } from "@/components/page";
import { Avatar, Badge, Button, Empty, Loading, Notice, Table } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { actionName, AUDIT_FILTERS, describe } from "@/lib/audit";
import { downloadCsv } from "@/lib/csv";
import { dateTime } from "@/lib/format";
import type { AuditEntry } from "@/lib/types";

const PAGE = 50;

/** Entries without a user come from a failed login, or without an address from the worker or the CLI. */
const actorName = (e: AuditEntry) => e.actor_name ?? (e.ip ? "Chưa đăng nhập" : "Hệ thống");

export default function AuditPage() {
  const [filter, setFilter] = useState("");
  return (
    <AdminPage href="/admin/audit" title="Nhật ký">
      <PageTitle title="Nhật ký kiểm tra">Chỉ ghi thêm, không ai sửa hay xóa được.</PageTitle>
      <div role="group" aria-label="Lọc nhật ký" className="flex flex-wrap gap-2">
        {AUDIT_FILTERS.map(({ label, query }) => (
          <button
            key={query}
            type="button"
            aria-pressed={filter === query}
            onClick={() => setFilter(query)}
            className={`rounded-full border px-3.5 py-1 text-xs font-medium ${
              filter === query ? "bg-inverse text-on-brand" : "text-secondary hover:bg-canvas"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <Entries key={filter} filter={filter} />
    </AdminPage>
  );
}

function Entries({ filter }: { filter: string }) {
  const path = `/api/admin/audit?limit=${PAGE}&${filter}`;
  const { data, error, reload } = useApi<AuditEntry[]>(path);
  const [older, setOlder] = useState<AuditEntry[][]>([]);
  const { busy, error: failure, run } = useAction();
  if (!data) return <Loading error={error} reload={reload} />;

  const entries = [...data, ...older.flat()];
  const more = (older.at(-1) ?? data).length === PAGE;
  const loadMore = () =>
    run(async () => {
      const next = await api<AuditEntry[]>(`${path}&before=${entries.at(-1)!.id}`);
      setOlder((pages) => [...pages, next]);
    });

  if (!entries.length) return <Empty title="Chưa có hoạt động nào" />;
  return (
    <>
      <Table head={["Thời gian", "Người thực hiện", "Hành động", "Địa chỉ IP", "Kết quả"]}>
        {entries.map((e) => (
          <tr key={e.id}>
            <td className="font-mono text-xs whitespace-nowrap">{dateTime(e.at)}</td>
            <td>
              <div className="flex items-center gap-2.5">
                <Avatar name={actorName(e)} />
                <div>
                  <p className="font-medium">{actorName(e)}</p>
                  <p className="text-xs break-all text-secondary">
                    {e.actor_email ?? (e.ip && e.target)}
                  </p>
                </div>
              </div>
            </td>
            <td>
              <p className="font-medium">{actionName(e.action)}</p>
              <p className="text-xs break-words text-secondary">{describe(e)}</p>
            </td>
            <td className="font-mono text-xs">{e.ip ?? "–"}</td>
            <td>
              <Badge tone={e.outcome === "ok" ? "success" : "danger"} dot>
                {e.outcome === "ok" ? "Thành công" : "Bị chặn"}
              </Badge>
            </td>
          </tr>
        ))}
      </Table>
      {failure && <Notice>{failure}</Notice>}
      <div className="flex justify-center gap-2">
        {more && (
          <Button busy={busy} onClick={() => void loadMore()}>
            Xem cũ hơn
          </Button>
        )}
        <Button
          icon={Download}
          onClick={() =>
            downloadCsv("nhat-ky.csv", [
              ["Thời gian", "Người thực hiện", "Hành động", "Chi tiết", "IP", "Kết quả"],
              ...entries.map((e) => [
                e.at,
                e.actor_email ?? actorName(e),
                actionName(e.action),
                describe(e) || e.target,
                e.ip,
                e.outcome === "ok" ? "Thành công" : "Bị chặn",
              ]),
            ])
          }
        >
          Xuất {entries.length} dòng đang xem
        </Button>
      </div>
    </>
  );
}
