"use client";

import { ChartLine, ScrollText } from "lucide-react";
import { useState } from "react";
import { AdminPage } from "@/components/admin-page";
import { LogLines } from "@/components/log-lines";
import { PageTitle } from "@/components/page";
import {
  Badge,
  Bar,
  Card,
  Checkbox,
  Empty,
  Loading,
  Notice,
  SelectField,
} from "@/components/ui";
import { useApi } from "@/lib/api";
import { bytes, number } from "@/lib/format";
import { duration, SERVICE_ROLES } from "@/lib/incidents";
import type { LogLine, Monitoring } from "@/lib/types";

const POLL_MS = 15_000;
/** Services whose logs are collected. */
const LOGGED = ["backend", "worker", "nginx", "postgres", "ollama", "n8n"];

export default function MonitoringPage() {
  return (
    <AdminPage href="/admin/monitoring" title="Giám sát">
      <MonitoringView />
    </AdminPage>
  );
}

function MonitoringView() {
  const { data, error, reload } = useApi<Monitoring>("/api/admin/monitoring", POLL_MS);
  if (!data) return <Loading error={error} reload={reload} />;
  if (!data.enabled) {
    return (
      <Empty title="Chưa bật giám sát">
        Thêm monitoring vào COMPOSE_PROFILES trong file .env trên máy chủ rồi khởi động lại.
      </Empty>
    );
  }
  const down = data.services.filter((s) => !s.up);
  return (
    <>
      <PageTitle
        title="Giám sát hệ thống"
        actions={
          <a
            href="/grafana/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-9 items-center gap-2 rounded-md border border-strong bg-surface px-4 py-1.5 font-medium hover:bg-canvas"
          >
            <ChartLine size={16} aria-hidden /> Mở Grafana
          </a>
        }
      >
        {down.length
          ? `${down.length} trong ${data.services.length} dịch vụ không phản hồi`
          : `Cả ${data.services.length} dịch vụ đang chạy`}
        . Tự cập nhật mỗi {POLL_MS / 1000} giây.
      </PageTitle>
      {!!error && <Notice>Không cập nhật được, đang hiện số liệu cũ.</Notice>}
      <Card className="grid gap-6 md:grid-cols-3">
        <Usage
          label="RAM"
          percent={data.memory.percent}
          of={data.memory.total && bytes(data.memory.total)}
          limit={85}
        />
        <Usage
          label="CPU"
          percent={data.cpu.percent}
          of={data.cpu.cores && `${data.cpu.cores} nhân`}
          limit={90}
        />
        <Usage
          label="Ổ đĩa"
          percent={data.disk.percent}
          of={data.disk.total && bytes(data.disk.total)}
          limit={80}
        />
      </Card>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.services.map((s) => (
          <li key={s.name} className="rounded-lg border bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium">{s.name}</p>
              <Badge tone={s.up ? "success" : "danger"} dot>
                {s.up ? "Đang chạy" : "Không phản hồi"}
              </Badge>
            </div>
            <p className="text-secondary">{SERVICE_ROLES[s.name]}</p>
            <p className="mt-1 text-xs text-tertiary">
              {[
                s.version && `Bản ${s.version.replace(/^v/, "")}`,
                s.started_at && `chạy được ${duration(s.started_at)}`,
              ]
                .filter(Boolean)
                .join(" · ") || "Chưa có thông tin"}
            </p>
          </li>
        ))}
      </ul>
      <Logs />
    </>
  );
}

function Usage({
  label,
  percent,
  of,
  limit,
}: {
  label: string;
  percent: number | null;
  of: string | number | null;
  limit: number;
}) {
  if (percent === null) return <Bar label={label} note="chưa có số liệu" value={0} />;
  return (
    <Bar
      label={label}
      note={`${number(Math.round(percent))}%${of ? ` của ${of}` : ""}`}
      value={percent / 100}
      warning={percent > limit}
    />
  );
}

function Logs() {
  const [service, setService] = useState("");
  const [problems, setProblems] = useState(false);
  const query = new URLSearchParams({ problems: String(problems), ...(service && { service }) });
  const { data, error, reload } = useApi<LogLine[]>(`/api/admin/logs?${query}`, POLL_MS);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg">
            <ScrollText size={18} aria-hidden /> Nhật ký gần đây
          </h2>
          <p className="text-secondary">
            Trong 6 giờ qua. Không ghi nội dung câu hỏi hay tài liệu của nhân viên.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <Checkbox
            label="Chỉ cảnh báo và lỗi"
            checked={problems}
            onChange={(e) => setProblems(e.target.checked)}
          />
          <SelectField
            label="Dịch vụ"
            value={service}
            onChange={(e) => setService(e.target.value)}
          >
            <option value="">Tất cả</option>
            {LOGGED.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </SelectField>
        </div>
      </div>
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : data.length ? (
        <LogLines lines={data.toReversed()} />
      ) : (
        <Empty title={problems ? "Không có cảnh báo hay lỗi nào" : "Chưa có dòng nào"} />
      )}
    </section>
  );
}
