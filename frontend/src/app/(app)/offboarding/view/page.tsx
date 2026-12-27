"use client";

import { CalendarClock, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { LeavingFields, leaverFacts, readLeaving } from "@/components/leaving";
import { Page, PageTitle } from "@/components/page";
import { Button, Card, Dialog, DialogActions, Facts, Loading, Notice } from "@/components/ui";
import { Fix, Interrupted, type State, Step, Stop } from "@/components/workflow-steps";
import { api, useAction, useApi } from "@/lib/api";
import { ApiError, fileError } from "@/lib/errors";
import { dateTime, day } from "@/lib/format";
import type { Leaving, WorkflowDetail, WorkflowStep } from "@/lib/types";
import {
  currentStep,
  isMoving,
  isOverdue,
  stepResult,
  stepTitle,
  WORKFLOW_STATUS,
  workflowCode,
} from "@/lib/workflows";

const POLL_MS = 15_000;
const POLL_FAST_MS = 3_000;
const CHANGEABLE: WorkflowDetail["status"][] = ["waiting", "rejected", "scheduled"];
type Offboarding = WorkflowDetail & { data: Leaving };

export default function OffboardingViewPage() {
  const id = Number(useSearchParams().get("id"));
  const [moving, setMoving] = useState(false);
  const {
    data: w,
    error,
    reload,
  } = useApi<Offboarding>(`/api/workflows/${id}`, moving ? POLL_FAST_MS : POLL_MS);
  if (w && moving !== isMoving(w)) setMoving(isMoving(w));

  if (w?.kind !== "offboarding") {
    return (
      <Page title="Nhân viên nghỉ việc">
        <Loading error={w ? new ApiError(404, "not_found") : error} reload={reload} />
      </Page>
    );
  }
  // Once the account is locked, what is left has to be done.
  const canCancel = !w.steps_finished && !["done", "stopped"].includes(w.status);
  return (
    <Page title={`Nghỉ việc: ${w.data.person}`}>
      <PageTitle
        title={`${w.data.person} nghỉ việc`}
        actions={
          w.can_manage &&
          canCancel && (
            <>
              {CHANGEABLE.includes(w.status) && <Change workflow={w} onDone={reload} />}
              <Stop id={w.id} label="Hủy yêu cầu" onDone={reload}>
                Tài khoản của {w.data.person} vẫn hoạt động như cũ.
              </Stop>
            </>
          )
        }
      >
        {workflowCode(w.id)} · {w.department} · nghỉ từ {day(w.data.leave_date)} ·{" "}
        {WORKFLOW_STATUS[w.status].label}
      </PageTitle>
      {!!error && <Notice>Không cập nhật được, đang hiện dữ liệu cũ.</Notice>}
      {isOverdue(w) && (
        <Notice tone="warning" title="Đã đến ngày nghỉ nhưng chưa được duyệt">
          Tài khoản vẫn hoạt động. Cần nhắc {w.approvers.join(", ") || "người duyệt"}, hoặc nhờ
          quản trị viên khóa ở trang Người dùng.
        </Notice>
      )}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Timeline workflow={w} reload={reload} />
        <aside className="space-y-4">
          <Card className="space-y-4">
            <h2 className="font-sans text-base font-semibold tracking-normal">Thông tin</h2>
            <Facts
              items={[
                ["Email", w.data.email],
                ["Lý do", w.data.reason],
                ["Thiết bị cần thu hồi", w.data.equipment.join(", ") || "Chưa ghi"],
                ...(w.steps_finished ? [] : leaverFacts(w.leaver)),
              ]}
            />
          </Card>
          <Card className="space-y-2 bg-canvas!">
            <ShieldCheck size={18} aria-hidden className="text-brand" />
            <p>
              Tài khoản chỉ bị khóa khi đã duyệt và đến ngày. Đổi ngày thì phải duyệt lại. Quy
              trình này không dùng AI.
            </p>
          </Card>
        </aside>
      </div>
    </Page>
  );
}

function Timeline({ workflow: w, reload }: { workflow: Offboarding; reload: () => void }) {
  const current = currentStep(w);
  const approved = !!w.decided_at && w.status !== "rejected";
  const started = w.status === "running" || w.status === "failed" || w.steps_finished > 0;
  const stateOf = (step: WorkflowStep): State =>
    step !== current ? step.status : step.action === "confirm_return" ? "waiting" : "running";
  return (
    <ol>
      <Step
        number={1}
        title="Nhân sự gửi yêu cầu"
        note={`${w.submitted_by_name} · ${dateTime(w.submitted_at!)}`}
        state="done"
      />
      <Step
        number={2}
        title="Trưởng phòng duyệt"
        note={
          w.status === "rejected"
            ? `${w.decided_by_name} từ chối: ${w.note}`
            : w.status === "waiting"
              ? `Đang chờ ${w.approvers.join(", ") || "người duyệt"}`
              : approved
                ? `${w.decided_by_name} duyệt · ${dateTime(w.decided_at!)}`
                : ""
        }
        state={
          w.status === "rejected"
            ? "failed"
            : w.status === "waiting"
              ? "waiting"
              : approved
                ? "done"
                : "pending"
        }
      />
      <Step
        number={3}
        title={`Đến ngày ${day(w.data.leave_date)}`}
        note={started ? "" : "Trước ngày này vẫn đổi hoặc hủy được"}
        state={started ? "done" : w.status === "scheduled" ? "waiting" : "pending"}
      />
      {w.steps.map((step, i) => (
        <Step
          key={step.id}
          number={i + 4}
          title={stepTitle(step)}
          note={step.status === "failed" ? `${fileError(step.error)}.` : stepResult(step)}
          state={stateOf(step)}
        >
          {step.status === "failed" && w.status === "failed" && w.can_manage && (
            <Fix id={w.id} step={step} canSkip={false} onDone={reload} />
          )}
          {step.action === "return_equipment" && step.result.ticket_id && (
            <Link
              href={`/support/view?id=${step.result.ticket_id}`}
              className="font-medium text-brand hover:underline"
            >
              Xem yêu cầu
            </Link>
          )}
        </Step>
      ))}
      {w.status === "running" && w.job_status === "failed" && w.can_manage && (
        <Interrupted id={w.id} onDone={reload} />
      )}
    </ol>
  );
}

function Change({ workflow: w, onDone }: { workflow: Offboarding; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const { busy, error, run, clearError } = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = readLeaving(new FormData(event.currentTarget));
    if (!(await run(() => api(`/api/offboarding/${w.id}`, { method: "PUT", body })))) return;
    setOpen(false);
    onDone();
  }

  return (
    <>
      <Button
        icon={CalendarClock}
        onClick={() => {
          clearError();
          setOpen(true);
        }}
      >
        {w.status === "rejected" ? "Sửa và gửi lại" : "Đổi ngày"}
      </Button>
      {open && (
        <Dialog title="Đổi yêu cầu nghỉ việc" onClose={() => setOpen(false)}>
          <form onSubmit={submit} className="space-y-4">
            <LeavingFields value={w.data} />
            {w.status === "scheduled" && (
              <Notice tone="warning">
                Lần duyệt trước không còn hiệu lực. Tài khoản chỉ bị khóa khi yêu cầu mới được duyệt.
              </Notice>
            )}
            {error && <Notice>{error}</Notice>}
            <DialogActions>
              <Button onClick={() => setOpen(false)}>Hủy</Button>
              <Button type="submit" variant="primary" busy={busy}>
                Gửi duyệt lại
              </Button>
            </DialogActions>
          </form>
        </Dialog>
      )}
    </>
  );
}
