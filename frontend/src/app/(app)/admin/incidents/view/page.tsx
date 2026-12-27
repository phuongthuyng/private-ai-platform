"use client";

import { ListChecks, ScrollText, Sparkles } from "lucide-react";
import { useSearchParams } from "next/navigation";
import type { FormEvent } from "react";
import { AdminPage } from "@/components/admin-page";
import { LogLines } from "@/components/log-lines";
import { PageTitle } from "@/components/page";
import { Badge, Button, Card, Facts, Loading, Notice, TextField } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { fileError } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { duration, INCIDENT_STATUS, incidentCode, SEVERITY } from "@/lib/incidents";
import type { IncidentDetail } from "@/lib/types";

const POLL_MS = 10_000;

export default function IncidentPage() {
  const id = Number(useSearchParams().get("id"));
  return (
    <AdminPage href="/admin/incidents" title={incidentCode(id)}>
      <IncidentView key={id} id={id} />
    </AdminPage>
  );
}

function IncidentView({ id }: { id: number }) {
  const { data: i, error, reload } = useApi<IncidentDetail>(`/api/admin/incidents/${id}`, POLL_MS);
  if (!i) return <Loading error={error} reload={reload} />;
  const status = INCIDENT_STATUS[i.status];
  return (
    <>
      <PageTitle title={i.title}>
        {incidentCode(i.id)} · bắt đầu {dateTime(i.started_at)} ·{" "}
        {i.status === "open" ? "đã kéo dài" : "kéo dài"} {duration(i.started_at, i.resolved_at)}
      </PageTitle>
      {!!error && <Notice>Không cập nhật được, đang hiện dữ liệu cũ.</Notice>}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <Summary incident={i} />
          <Evidence evidence={i.evidence} />
        </div>
        <aside className="space-y-4">
          <Card>
            <Facts
              items={[
                [
                  "Trạng thái",
                  <Badge key="status" tone={status.tone} dot>
                    {status.label}
                  </Badge>,
                ],
                [
                  "Mức độ",
                  <Badge key="severity" tone={SEVERITY[i.severity].tone}>
                    {SEVERITY[i.severity].label}
                  </Badge>,
                ],
                ["Đối tượng", i.target || "–"],
                ["Cảnh báo", i.alert],
                ["Kết thúc", i.resolved_at ? dateTime(i.resolved_at) : "Chưa"],
              ]}
            />
          </Card>
          {i.steps.length > 0 && (
            <Card className="space-y-3">
              <h2 className="flex items-center gap-2 font-sans text-base font-semibold tracking-normal">
                <ListChecks size={18} aria-hidden className="text-brand" /> Nên kiểm tra
              </h2>
              <ol className="list-decimal space-y-2 pl-5 text-secondary">
                {i.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </Card>
          )}
          <Conclusion incident={i} onDone={reload} />
        </aside>
      </div>
    </>
  );
}

function Summary({ incident: i }: { incident: IncidentDetail }) {
  const working = i.job_status === "queued" || i.job_status === "processing";
  return (
    <Card className="space-y-2 bg-ai-subtle!">
      <h2 className="flex items-center gap-2 font-sans text-base font-semibold tracking-normal">
        <Sparkles size={18} aria-hidden className="text-brand" /> AI tóm tắt nhật ký
      </h2>
      {i.summary ? (
        <>
          <p className="whitespace-pre-wrap">{i.summary}</p>
          <p className="text-xs text-secondary">
            AI chỉ đọc nhật ký bên dưới, không thao tác gì trên máy chủ. Cần đối chiếu trước khi kết
            luận.
          </p>
        </>
      ) : (
        <p role="status" className="text-secondary">
          {working
            ? "Đang đọc nhật ký quanh lúc xảy ra…"
            : i.job_status === "failed"
              ? `Không tóm tắt được: ${fileError(i.job_error)}. Xem nhật ký bên dưới.`
              : i.evidence?.logs.length
                ? "Bản tóm tắt có chi tiết không khớp với nhật ký nên không được hiển thị."
                : "Không có cảnh báo hay lỗi nào trong nhật ký để tóm tắt."}
        </p>
      )}
    </Card>
  );
}

function Evidence({ evidence }: { evidence: IncidentDetail["evidence"] }) {
  if (!evidence) return null;
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 text-lg">
        <ScrollText size={18} aria-hidden /> Bằng chứng
      </h2>
      {evidence.measures.length > 0 && (
        <dl className="flex flex-wrap gap-3">
          {evidence.measures.map((m) => (
            <div key={m.name} className="rounded-lg border bg-surface px-4 py-3">
              <dt className="text-secondary">{m.name} lúc cảnh báo</dt>
              <dd>
                <span className="text-lg font-semibold">{m.during}%</span>
                {m.before !== null && (
                  <span className="text-xs text-tertiary"> · 15 phút trước {m.before}%</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {evidence.logs.length > 0 ? (
        <>
          <p className="text-secondary">
            {evidence.logs.length} loại cảnh báo và lỗi khác nhau, từ {evidence.lines_read} dòng
            nhật ký.
          </p>
          <LogLines lines={evidence.logs} />
        </>
      ) : (
        <p className="text-secondary">
          Nhật ký quanh lúc xảy ra không có cảnh báo hay lỗi nào.
        </p>
      )}
    </section>
  );
}

function Conclusion({ incident: i, onDone }: { incident: IncidentDetail; onDone: () => void }) {
  const { busy, error, run } = useAction();

  async function close(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("text"));
    if (await run(() => api(`/api/admin/incidents/${i.id}/close`, { method: "POST", body: { text } })))
      onDone();
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-sans text-base font-semibold tracking-normal">Kết luận</h2>
      {i.status === "closed" ? (
        <>
          <p className="whitespace-pre-wrap">{i.conclusion}</p>
          <p className="text-xs text-secondary">
            {i.closed_by_name} · {dateTime(i.closed_at!)}
          </p>
        </>
      ) : i.status === "open" ? (
        <p className="text-secondary">
          Cảnh báo vẫn còn. Ghi kết luận và đóng được sau khi cảnh báo kết thúc.
        </p>
      ) : (
        <form onSubmit={close} className="space-y-3">
          <TextField
            label="Nguyên nhân và cách xử lý"
            name="text"
            required
            maxLength={1000}
            autoComplete="off"
          />
          {error && <Notice>{error}</Notice>}
          <Button type="submit" variant="primary" busy={busy}>
            Đóng sự cố
          </Button>
        </form>
      )}
    </Card>
  );
}
