"use client";

import { BookOpen, Clock, MessageSquare, Users } from "lucide-react";
import Link from "next/link";
import { AdminPage } from "@/components/admin-page";
import { PageTitle } from "@/components/page";
import { Badge, Bar, Card, Loading, Stat } from "@/components/ui";
import { useApi } from "@/lib/api";
import { isPending } from "@/lib/documents";
import { fileError } from "@/lib/errors";
import { bytes, number } from "@/lib/format";
import type { Day, Doc, FolderSource, Health, Models, Usage } from "@/lib/types";

const REFRESH_MS = 30_000;

export default function OverviewPage() {
  return (
    <AdminPage href="/admin" title="Tổng quan">
      <Overview />
    </AdminPage>
  );
}

function Overview() {
  const days = useApi<Day[]>("/api/admin/overview", REFRESH_MS);
  const usage = useApi<Usage>("/api/admin/usage", REFRESH_MS);
  const documents = useApi<Doc[]>("/api/documents", REFRESH_MS);
  const sources = useApi<FolderSource[]>("/api/admin/sources", REFRESH_MS);

  return (
    <>
      <PageTitle title="Tổng quan hệ thống">
        Mức sử dụng trợ lý AI, chất lượng câu trả lời và tình trạng máy chủ. Tự cập nhật mỗi 30
        giây.
      </PageTitle>
      {days.data ? (
        <>
          <Stats days={days.data} />
          <div className="grid gap-4 xl:grid-cols-[1.9fr_1fr]">
            <Chart days={days.data} />
            <SystemStatus documents={documents.data} />
          </div>
        </>
      ) : (
        <Loading error={days.error} reload={days.reload} />
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <TopDepartments usage={usage.data} error={usage.error} />
        <Attention usage={usage.data} documents={documents.data} sources={sources.data} />
      </div>
    </>
  );
}

const seconds = (d: Day) =>
  d.average_ms === null ? "–" : `${number(d.average_ms / 1000)} giây`;
const missed = (d: Day) =>
  d.about_documents ? `${number((d.not_found / d.about_documents) * 100)}%` : "–";

function Stats({ days }: { days: Day[] }) {
  const [yesterday, today] = days.slice(-2);
  const before = (value: string | number) => `Hôm qua: ${value}`;
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      <Stat
        label="Câu hỏi hôm nay"
        value={number(today.questions)}
        note={before(number(yesterday.questions))}
        icon={MessageSquare}
      />
      <Stat
        label="Người dùng hoạt động"
        value={number(today.active_users)}
        note={before(number(yesterday.active_users))}
        icon={Users}
      />
      <Stat
        label="Thời gian trả lời TB"
        value={seconds(today)}
        note={before(seconds(yesterday))}
        icon={Clock}
      />
      <Stat
        label="Không tìm thấy"
        value={missed(today)}
        note={`${before(missed(yesterday))} · trên câu hỏi về tài liệu`}
        icon={BookOpen}
      />
    </div>
  );
}

const WEEKDAY = new Intl.DateTimeFormat("vi-VN", { weekday: "short", timeZone: "UTC" });
const SERIES = [
  { label: "Có trong tài liệu", color: "bg-brand", of: (d: Day) => d.about_documents - d.not_found },
  { label: "Không tìm thấy", color: "bg-status-warning", of: (d: Day) => d.not_found },
  { label: "Hỏi tự do", color: "bg-muted", of: (d: Day) => d.questions - d.about_documents },
];

function Chart({ days }: { days: Day[] }) {
  const total = days.reduce((sum, d) => sum + d.questions, 0);
  const max = Math.max(1, ...days.map((d) => d.questions));
  return (
    <Card className="flex flex-col">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-sans text-base tracking-normal">Số câu hỏi theo ngày</h2>
          <p className="text-xs text-secondary">
            7 ngày qua: {number(total)} câu hỏi, trung bình {number(total / days.length)} mỗi ngày
          </p>
        </div>
        <ul className="flex flex-wrap gap-3 text-xs text-secondary">
          {SERIES.map((s) => (
            <li key={s.label} className="flex items-center gap-1.5">
              <span className={`size-2.5 rounded-xs ${s.color}`} aria-hidden /> {s.label}
            </li>
          ))}
        </ul>
      </div>
      <ol className="mt-6 grid min-h-52 flex-1 grid-cols-7 gap-2 border-b sm:gap-6">
        {days.map((d) => (
          <li
            key={d.day}
            title={SERIES.map((s) => `${s.label}: ${s.of(d)}`).join("\n")}
            className="flex flex-col items-center justify-end gap-1"
          >
            <span className="font-mono text-xs text-secondary">{number(d.questions)}</span>
            <span
              aria-hidden
              className="flex w-full max-w-11 flex-col-reverse gap-0.5 overflow-hidden rounded-t-sm"
              style={{ height: `${(d.questions / max) * 85}%` }}
            >
              {SERIES.map(
                (s) =>
                  s.of(d) > 0 && (
                    <span key={s.label} className={s.color} style={{ flexGrow: s.of(d) }} />
                  ),
              )}
            </span>
            <span className="sr-only">
              {SERIES.map((s) => `${s.label}: ${s.of(d)}`).join(", ")}
            </span>
          </li>
        ))}
      </ol>
      <ol aria-hidden className="mt-2 grid grid-cols-7 gap-2 text-center text-xs sm:gap-6">
        {days.map((d) => (
          <li key={d.day}>{WEEKDAY.format(new Date(d.day))}</li>
        ))}
      </ol>
    </Card>
  );
}

const PARTS = [
  { check: "ollama", name: "Máy chủ model" },
  { check: "chat_model", name: "Model trả lời" },
  { check: "embed_model", name: "Model tìm kiếm" },
  { check: "postgres", name: "Cơ sở dữ liệu" },
];

function SystemStatus({ documents }: { documents?: Doc[] }) {
  const { data, error } = useApi<Health>("/health", REFRESH_MS);
  const models = useApi<Models>("/api/admin/models", REFRESH_MS);
  const waiting = documents?.filter(isPending).length;
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-sans text-base tracking-normal">Tình trạng hệ thống</h2>
        {(data || !!error) && (
          <Badge tone={data?.status === "ok" ? "success" : "danger"} dot>
            {data?.status === "ok" ? "Ổn định" : "Có sự cố"}
          </Badge>
        )}
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <ul className="space-y-3">
          {PARTS.map(({ check, name }) => {
            const state = data.checks[check];
            return (
              <li key={check} className="flex items-center justify-between gap-3">
                <span className="font-medium">{name}</span>
                <Badge tone={state === "ok" ? "success" : "danger"} dot>
                  {state === "ok"
                    ? "Hoạt động"
                    : state === "not pulled"
                      ? "Chưa tải model"
                      : "Không phản hồi"}
                </Badge>
              </li>
            );
          })}
          <li className="flex items-center justify-between gap-3">
            <span className="font-medium">Hàng chờ đọc tài liệu</span>
            <Badge tone={waiting ? "warning" : "success"} dot>
              {waiting ? `${waiting} tài liệu` : "Trống"}
            </Badge>
          </li>
          <li className="flex items-center justify-between gap-3">
            <span className="font-medium">RAM còn trống</span>
            <span className="font-mono text-xs text-secondary">
              {models.data ? bytes(models.data.free_ram) : "–"}
            </span>
          </li>
        </ul>
      )}
    </Card>
  );
}

function TopDepartments({ usage, error }: { usage?: Usage; error: unknown }) {
  const top = [...(usage?.departments ?? [])].sort((a, b) => b.requests - a.requests).slice(0, 5);
  const total = top.reduce((sum, d) => sum + d.requests, 0);
  return (
    <Card className="space-y-4">
      <h2 className="font-sans text-base tracking-normal">Phòng ban hỏi nhiều nhất tháng này</h2>
      {!usage ? (
        <Loading error={error} />
      ) : total === 0 ? (
        <p className="text-secondary">Chưa có câu hỏi nào trong tháng.</p>
      ) : (
        <ul className="space-y-3">
          {top.map((d) => (
            <li key={d.id}>
              <Bar
                label={d.name}
                note={`${number(d.requests)} câu hỏi`}
                value={d.requests / top[0].requests}
              />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Attention({
  usage,
  documents = [],
  sources = [],
}: {
  usage?: Usage;
  documents?: Doc[];
  sources?: FolderSource[];
}) {
  const items = [
    ...sources
      .filter((s) => s.last_error)
      .map((s) => ({
        key: `s${s.id}`,
        href: "/admin/sources",
        text: `Không đồng bộ được ${s.path}`,
        note: "Nguồn",
      })),
    ...documents
      .filter((d) => d.status === "failed")
      .map((d) => ({
        key: `d${d.id}`,
        href: `/documents/view?id=${d.id}`,
        text: `${d.name}: ${fileError(d.error)}`,
        note: "Tài liệu",
      })),
    ...(usage?.departments ?? [])
      .filter((d) => d.monthly_token_quota && d.tokens / d.monthly_token_quota >= 0.8)
      .map((d) => ({
        key: `q${d.id}`,
        href: "/admin/usage",
        text: `${d.name} đã dùng ${Math.round((d.tokens / d.monthly_token_quota!) * 100)}% hạn mức`,
        note: "Hạn mức",
      })),
  ];
  return (
    <Card className="space-y-3">
      <h2 className="font-sans text-base tracking-normal">Cần xử lý</h2>
      {items.length ? (
        <ul>
          {items.slice(0, 6).map((item) => (
            <li key={item.key} className="border-b last:border-0">
              <Link
                href={item.href}
                className="flex items-center justify-between gap-3 py-2.5 hover:text-brand"
              >
                <span className="min-w-0 break-words">{item.text}</span>
                <Badge tone="warning">{item.note}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-secondary">
          Không có tài liệu lỗi, nguồn lỗi hay phòng ban sắp hết hạn mức.
        </p>
      )}
      {items.length > 6 && (
        <p className="text-xs text-tertiary">Và {items.length - 6} mục khác.</p>
      )}
    </Card>
  );
}
