"use client";

import Link from "next/link";
import { AdminPage } from "@/components/admin-page";
import { PageTitle } from "@/components/page";
import { Badge, Empty, Loading, Notice, Table } from "@/components/ui";
import { useApi } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { duration, INCIDENT_STATUS, incidentCode, SEVERITY } from "@/lib/incidents";
import type { Incident } from "@/lib/types";

const POLL_MS = 15_000;

export default function IncidentsPage() {
  return (
    <AdminPage href="/admin/incidents" title="Sự cố">
      <PageTitle title="Sự cố">
        Mỗi cảnh báo của hệ thống giám sát mở một sự cố và gửi thư cho quản trị viên.
      </PageTitle>
      <Incidents />
    </AdminPage>
  );
}

function Incidents() {
  const { data, error, reload } = useApi<Incident[]>("/api/admin/incidents", POLL_MS);
  if (!data) return <Loading error={error} reload={reload} />;
  if (!data.length) {
    return <Empty title="Chưa có sự cố nào">Sự cố tự xuất hiện ở đây khi có cảnh báo.</Empty>;
  }
  return (
    <>
      {!!error && <Notice>Không cập nhật được, đang hiện dữ liệu cũ.</Notice>}
      <Table head={["Sự cố", "Mức độ", "Trạng thái", "Bắt đầu", "Kéo dài"]}>
        {data.map((i) => (
          <tr key={i.id}>
            <td>
              <Link
                href={`/admin/incidents/view?id=${i.id}`}
                className="font-medium text-brand hover:underline"
              >
                {i.title}
              </Link>
              <p className="text-xs text-secondary">
                {incidentCode(i.id)}
                {i.target && ` · ${i.target}`}
              </p>
            </td>
            <td>
              <Badge tone={SEVERITY[i.severity].tone}>{SEVERITY[i.severity].label}</Badge>
            </td>
            <td>
              <Badge tone={INCIDENT_STATUS[i.status].tone} dot>
                {INCIDENT_STATUS[i.status].label}
              </Badge>
            </td>
            <td className="whitespace-nowrap">{dateTime(i.started_at)}</td>
            <td className="whitespace-nowrap">{duration(i.started_at, i.resolved_at)}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}
