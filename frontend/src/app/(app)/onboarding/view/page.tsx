"use client";

import { Check, Mail, RefreshCw, Send, ShieldCheck, Sparkles } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { EmployeeFields, readEmployee } from "@/components/employee-fields";
import { Page, PageTitle } from "@/components/page";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Confirm,
  Dialog,
  DialogActions,
  Facts,
  Field,
  Loading,
  Notice,
  TextField,
  type Tone,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { ApiError, fileError } from "@/lib/errors";
import { dateTime, day } from "@/lib/format";
import type { NewEmployee, WorkflowDetail, WorkflowStep } from "@/lib/types";
import {
  currentStep,
  isMoving,
  isPlanning,
  readLines,
  stepResult,
  stepTitle,
  WORKFLOW_STATUS,
  workflowCode,
} from "@/lib/workflows";

const POLL_MS = 15_000;
const POLL_FAST_MS = 3_000;
type Onboarding = WorkflowDetail & { data: NewEmployee };

export default function OnboardingViewPage() {
  const id = Number(useSearchParams().get("id"));
  const [moving, setMoving] = useState(false);
  const {
    data: w,
    error,
    reload,
  } = useApi<Onboarding>(`/api/workflows/${id}`, moving ? POLL_FAST_MS : POLL_MS);
  if (w && moving !== isMoving(w)) setMoving(isMoving(w));

  // An access request has a code of the same form, so its number can end up in the address here.
  if (w?.kind !== "onboarding") {
    return (
      <Page title="Nhân viên mới">
        <Loading error={w ? new ApiError(404, "not_found") : error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page title={`Nhận việc: ${w.data.full_name}`}>
      <PageTitle
        title={`${w.data.full_name}, ${w.data.position}`}
        actions={w.can_manage && !["done", "stopped"].includes(w.status) && (
          <Stop id={w.id} started={w.steps_finished > 0} onDone={reload} />
        )}
      >
        Bắt đầu {day(w.data.start_date)} · Quy trình {workflowCode(w.id)} ·{" "}
        {WORKFLOW_STATUS[w.status].label}
      </PageTitle>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Timeline workflow={w} reload={reload} />
        <aside className="space-y-4">
          <Card className="space-y-4">
            <h2 className="font-sans text-base font-semibold tracking-normal">Thông tin</h2>
            <Facts
              items={[
                ["Phòng ban", w.department],
                ["Người duyệt", w.decided_by_name ?? (w.approvers.join(", ") || "Chưa có")],
                ["Loại hợp đồng", w.data.contract],
                ["Email", w.data.email],
                ["Thiết bị", w.data.equipment.join(", ") || "–"],
              ]}
            />
          </Card>
          <Card className="space-y-2 bg-canvas!">
            <ShieldCheck size={18} aria-hidden className="text-brand" />
            <p>
              Bước đã xong không chạy lại. Bỏ qua một bước cần ghi lý do và được lưu vào nhật ký.
            </p>
          </Card>
        </aside>
      </div>
    </Page>
  );
}

function Timeline({ workflow: w, reload }: { workflow: Onboarding; reload: () => void }) {
  const planning = isPlanning(w);
  const editable = w.status === "draft" || w.status === "rejected";
  const found = w.data.proposed;
  const nothing = found && !found.equipment.length && !found.documents.length;
  const current = currentStep(w);
  return (
    <ol>
      <Step
        number={1}
        title="Nhân sự nhập thông tin"
        note={`${w.created_by_name} · ${dateTime(w.created_at)}`}
        state="done"
      />
      <Step
        number={2}
        title="AI đọc ghi chú"
        note={
          planning
            ? "Đang tìm thiết bị và tài liệu cần xin quyền…"
            : w.status === "draft" && w.job_status === "failed"
              ? `${fileError(w.job_error)}. Hãy điền tay ở bước 3.`
              : !w.data.note
                ? "Không có ghi chú"
                : nothing
                  ? "Ghi chú không nêu thiết bị hay tài liệu nào"
                  : found
                    ? "Đã tìm thấy việc cần làm, Nhân sự kiểm tra lại"
                    : "Nhân sự tự điền"
        }
        state={planning ? "running" : "done"}
      />
      <Step
        number={3}
        title={editable ? "Nhân sự kiểm tra và gửi duyệt" : "Trưởng phòng duyệt"}
        note={
          w.status === "rejected"
            ? `${w.decided_by_name} từ chối: ${w.note}`
            : w.status === "waiting"
              ? `Đang chờ ${w.approvers.join(", ") || "trưởng phòng"}`
              : w.decided_at
                ? `${w.decided_by_name} duyệt · ${dateTime(w.decided_at)}`
                : ""
        }
        state={
          w.status === "rejected"
            ? "failed"
            : w.status === "waiting" || (editable && !planning)
              ? "waiting"
              : w.decided_at
                ? "done"
                : "pending"
        }
      >
        {editable && !planning && w.can_manage && (
          <Draft key={w.version} workflow={w} reload={reload} />
        )}
      </Step>
      {!editable &&
        w.steps.map((step, i) => (
          <Step
            key={step.id}
            number={i + 4}
            title={stepTitle(step)}
            note={
              step.status === "skipped"
                ? `Lý do bỏ qua: ${step.skip_reason}`
                : step.status === "failed"
                  ? `${fileError(step.error)}${step.attempts > 1 ? `. Đã thử ${step.attempts} lần.` : "."}`
                  : stepResult(step)
            }
            state={step === current ? "running" : step.status}
          >
            {step.status === "failed" && w.status === "failed" && w.can_manage && (
              <Fix id={w.id} step={step} onDone={reload} />
            )}
            {step.action === "draft_welcome" && step.result.text && (
              <Letter name={w.data.full_name} step={step} />
            )}
          </Step>
        ))}
      {w.status === "running" && w.job_status === "failed" && (
        <Interrupted id={w.id} onDone={reload} />
      )}
    </ol>
  );
}

type State = "done" | "running" | "waiting" | "failed" | "pending" | "skipped";
const STATES: Record<State, { label: string; tone: Tone; mark: string }> = {
  done: { label: "Xong", tone: "success", mark: "bg-brand text-on-brand" },
  running: { label: "Đang chạy", tone: "info", mark: "bg-brand-subtle text-brand" },
  waiting: { label: "Đang chờ", tone: "warning", mark: "bg-brand-subtle text-brand" },
  failed: { label: "Bị lỗi", tone: "danger", mark: "bg-danger text-on-brand" },
  pending: { label: "Chưa chạy", tone: "neutral", mark: "bg-subtle text-secondary" },
  skipped: { label: "Bỏ qua", tone: "warning", mark: "bg-subtle text-secondary" },
};

function Step({
  number,
  title,
  note,
  state,
  children,
}: {
  number: number;
  title: string;
  note: string;
  state: State;
  children?: ReactNode;
}) {
  const { label, tone, mark } = STATES[state];
  return (
    <li className="group relative flex gap-4 pb-8 last:pb-0">
      <span
        aria-hidden
        className={`absolute top-8 bottom-0 left-[15px] w-0.5 group-last:hidden ${state === "done" ? "bg-brand" : "bg-muted"}`}
      />
      <span
        aria-hidden
        className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold ${mark}`}
      >
        {state === "done" ? <Check size={16} /> : number}
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium">{title}</p>
            {note && (
              <p
                className={`text-xs break-words ${state === "failed" ? "text-danger" : "text-secondary"}`}
              >
                {note}
              </p>
            )}
          </div>
          <Badge tone={tone} dot={state === "done"}>
            {label}
          </Badge>
        </div>
        {children}
      </div>
    </li>
  );
}

function Draft({ workflow: w, reload }: { workflow: Onboarding; reload: () => void }) {
  const all = useApi<{ id: number; name: string }[]>("/api/workflows/departments");
  const [department, setDepartment] = useState(w.data.department_id);
  const [documents, setDocuments] = useState(w.data.documents);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  if (!all.data) return <Loading error={all.error} reload={all.reload} />;
  const found = w.data.proposed;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const send = (event.nativeEvent as SubmitEvent).submitter?.dataset.send;
    const body = {
      ...readEmployee(form),
      email: String(form.get("email")),
      equipment: readLines(String(form.get("equipment"))),
      documents: documents.filter((id) => id !== department),
    };
    setSaved(false);
    await run(async () => {
      await api(`/api/onboarding/${w.id}`, { method: "PUT", body });
      if (send) await api(`/api/onboarding/${w.id}/submit`, { method: "POST" });
      else setSaved(true);
    });
    // Also after a refusal: the draft itself was saved.
    reload();
  }

  return (
    <Card>
      <form onSubmit={save} onChange={() => setSaved(false)} className="space-y-4">
        {found && (found.equipment.length > 0 || found.documents.length > 0) && (
          <p className="flex gap-2 rounded-md bg-ai-subtle px-4 py-3">
            <Sparkles size={16} aria-hidden className="mt-1 shrink-0 text-brand" />
            AI đã điền thiết bị và tài liệu theo ghi chú. Hãy sửa nếu chưa đúng.
          </p>
        )}
        <EmployeeFields departments={all.data} value={w.data} onDepartment={setDepartment} />
        <Field
          name="email"
          type="email"
          label="Email công ty"
          defaultValue={w.data.email}
          maxLength={254}
          required
        />
        <TextField
          name="equipment"
          label="Thiết bị, mỗi dòng một món"
          defaultValue={w.data.equipment.join("\n")}
          rows={2}
        />
        <fieldset className="space-y-2.5">
          <legend className="mb-2 font-medium">Xin quyền đọc thêm tài liệu của</legend>
          {all.data
            .filter((d) => d.id !== department)
            .map((d) => (
              <Checkbox
                key={d.id}
                label={d.name}
                checked={documents.includes(d.id)}
                onChange={() =>
                  setDocuments(
                    documents.includes(d.id)
                      ? documents.filter((id) => id !== d.id)
                      : [...documents, d.id],
                  )
                }
              />
            ))}
          <p className="text-xs text-tertiary">
            Trưởng phòng đó duyệt riêng, sau khi tài khoản được tạo. Quyền có hạn 90 ngày.
          </p>
        </fieldset>
        {error && <Notice>{error}</Notice>}
        {saved && (
          <p role="status" className="text-success">
            Đã lưu, chưa gửi duyệt.
          </p>
        )}
        <DialogActions>
          <Button type="submit" busy={busy}>
            Lưu nháp
          </Button>
          <Button type="submit" data-send="true" variant="primary" icon={Send} busy={busy}>
            Gửi trưởng phòng duyệt
          </Button>
        </DialogActions>
      </form>
    </Card>
  );
}

function Fix({ id, step, onDone }: { id: number; step: WorkflowStep; onDone: () => void }) {
  const [open, setOpen] = useState<"email" | "skip" | null>(null);
  const { busy, error, run, clearError } = useAction();
  const taken = step.error === "email_exists";

  async function send(path: "retry" | "skip", body: object) {
    if (!(await run(() => api(`/api/workflows/${id}/${path}`, { method: "POST", body })))) return;
    setOpen(null);
    onDone();
  }
  function show(dialog: "email" | "skip") {
    clearError();
    setOpen(dialog);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    void send(open === "email" ? "retry" : "skip", body);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {taken ? (
          <Button variant="primary" onClick={() => show("email")}>
            Đổi email và thử lại
          </Button>
        ) : (
          <Button
            variant="primary"
            icon={RefreshCw}
            busy={busy}
            onClick={() => void send("retry", {})}
          >
            Thử lại
          </Button>
        )}
        <Button onClick={() => show("skip")}>Bỏ qua bước này</Button>
      </div>
      {error && !open && <Notice>{error}</Notice>}
      {open && (
        <Dialog
          title={open === "email" ? "Đổi email và thử lại" : "Bỏ qua bước này?"}
          onClose={() => setOpen(null)}
        >
          <form onSubmit={submit} className="space-y-4">
            {open === "email" ? (
              <Field
                name="email"
                type="email"
                label="Email mới"
                defaultValue={step.action === "create_account" ? step.args.email : ""}
                maxLength={254}
                required
              />
            ) : (
              <TextField
                name="reason"
                label="Lý do"
                hint="Lý do được lưu vào nhật ký. Các bước sau vẫn chạy tiếp."
                maxLength={500}
                rows={2}
                required
              />
            )}
            {error && <Notice>{error}</Notice>}
            <DialogActions>
              <Button onClick={() => setOpen(null)}>Hủy</Button>
              <Button type="submit" variant="primary" busy={busy}>
                {open === "email" ? "Thử lại" : "Bỏ qua"}
              </Button>
            </DialogActions>
          </form>
        </Dialog>
      )}
    </div>
  );
}

/** The worker was cut off several times in a row. */
function Interrupted({ id, onDone }: { id: number; onDone: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <li className="space-y-3 pt-8">
      <Notice title="Quy trình bị ngắt giữa chừng">Các bước đã xong được giữ nguyên.</Notice>
      {error && <Notice>{error}</Notice>}
      <Button
        icon={RefreshCw}
        busy={busy}
        onClick={() =>
          void run(() => api(`/api/workflows/${id}/retry`, { method: "POST", body: {} })).then(
            (ok) => ok && onDone(),
          )
        }
      >
        Chạy tiếp
      </Button>
    </li>
  );
}

function Letter({ name, step }: { name: string; step: WorkflowStep }) {
  const [draft, setDraft] = useState(step.result.text ?? "");
  const subject = encodeURIComponent(`Chào mừng ${name}`);
  return (
    <Card className="space-y-3">
      <TextField
        label="Bản nháp, chưa gửi"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={9}
      />
      <a
        href={`mailto:?subject=${subject}&body=${encodeURIComponent(draft)}`}
        className="flex min-h-9 w-fit items-center gap-2 rounded-md border border-strong px-4 font-medium hover:bg-canvas"
      >
        <Mail size={16} aria-hidden /> Mở trong ứng dụng email
      </a>
    </Card>
  );
}

function Stop({ id, started, onDone }: { id: number; started: boolean; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useAction();
  async function stop() {
    if (!(await run(() => api(`/api/workflows/${id}/stop`, { method: "POST" })))) return;
    setAsking(false);
    onDone();
  }
  return (
    <>
      <Button onClick={() => setAsking(true)}>Dừng quy trình</Button>
      {asking && (
        <Confirm
          title="Dừng quy trình?"
          action="Dừng"
          busy={busy}
          error={error}
          onConfirm={() => void stop()}
          onClose={() => setAsking(false)}
        >
          Các bước còn lại sẽ không chạy và không mở lại được.
          {started && " Những bước đã xong vẫn giữ nguyên."}
        </Confirm>
      )}
    </>
  );
}
