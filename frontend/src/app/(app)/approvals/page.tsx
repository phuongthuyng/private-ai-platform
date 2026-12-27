"use client";

import { ArrowLeft, Check, Circle, FileText, UserMinus, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Page, PageTitle } from "@/components/page";
import {
  Badge,
  Button,
  Card,
  Confirm,
  Empty,
  Facts,
  Loading,
  Notice,
  Pills,
  Table,
  TextField,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { fileError } from "@/lib/errors";
import { leaverFacts } from "@/components/leaving";
import { ago, CONFIDENTIALITY, dateTime, day } from "@/lib/format";
import type { Confidentiality, Grant, Workflow, WorkflowDetail, WorkflowStep } from "@/lib/types";
import {
  isMoving,
  stepEffect,
  stepResult,
  todayValue,
  WORKFLOW_STATUS,
  workflowNote,
  workflowTitle,
} from "@/lib/workflows";

const POLL_MS = 20_000;
const POLL_FAST_MS = 3_000;
const ICONS = { onboarding: UserPlus, offboarding: UserMinus, access: FileText };
type Tab = "waiting" | "decided" | "grants";

export default function ApprovalsPage() {
  const [tab, setTab] = useState<Tab>("waiting");
  const id = Number(useSearchParams().get("id")) || null;
  const waiting = useApi<Workflow[]>("/api/workflows?scope=waiting", POLL_MS);
  return (
    <Page title="Phê duyệt" plain>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className={`px-4 pt-5 sm:px-8 ${id ? "max-lg:hidden" : ""}`}>
          <Pills
            label="Mục phê duyệt"
            value={tab}
            onChange={setTab}
            items={[
              { id: "waiting", label: "Chờ bạn duyệt", count: waiting.data?.length ?? 0 },
              { id: "decided", label: "Bạn đã quyết định" },
              { id: "grants", label: "Quyền đang cấp" },
            ]}
          />
        </div>
        {tab === "grants" ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-8">
            <Grants />
          </div>
        ) : (
          <Requests key={tab} tab={tab} id={id} onDecided={waiting.reload} />
        )}
      </div>
    </Page>
  );
}

function Requests({
  tab,
  id,
  onDecided,
}: {
  tab: "waiting" | "decided";
  id: number | null;
  onDecided: () => void;
}) {
  const { data, error, reload } = useApi<Workflow[]>(`/api/workflows?scope=${tab}`, POLL_MS);
  if (!data) return <Loading error={error} reload={reload} />;
  // On a wide screen the first request is open next to the list.
  const shown = id ?? data[0]?.id;
  if (!shown) {
    return (
      <div className="p-4 sm:p-8">
        <Empty title={tab === "waiting" ? "Không có việc nào chờ duyệt" : "Chưa có quyết định nào"}>
          Yêu cầu nhận việc, nghỉ việc và xin đọc tài liệu của phòng sẽ hiện ở đây.
        </Empty>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1">
      <ul
        className={`w-full shrink-0 space-y-1 overflow-y-auto p-4 lg:w-96 lg:border-r ${id ? "max-lg:hidden" : ""}`}
      >
        {data.map((w) => (
          <li key={w.id}>
            <Item workflow={w} active={w.id === shown} waiting={tab === "waiting"} />
          </li>
        ))}
      </ul>
      <div className={`min-w-0 flex-1 overflow-y-auto ${id ? "" : "max-lg:hidden"}`}>
        <Request
          key={shown}
          id={shown}
          onDecided={() => {
            reload();
            onDecided();
          }}
        />
      </div>
    </div>
  );
}

function Item({
  workflow: w,
  active,
  waiting,
}: {
  workflow: Workflow;
  active: boolean;
  waiting: boolean;
}) {
  const Icon = ICONS[w.kind];
  return (
    <Link
      href={`/approvals?id=${w.id}`}
      aria-current={active ? "true" : undefined}
      className={`flex items-center gap-3 rounded-lg p-3 ${active ? "lg:bg-canvas" : ""} hover:bg-canvas`}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-brand-subtle text-brand">
        <Icon size={18} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium break-words">{workflowTitle(w)}</span>
        <span className="block text-xs text-secondary">{workflowNote(w)}</span>
      </span>
      {waiting ? (
        <span className="shrink-0 text-xs text-tertiary">{ago(w.submitted_at!)}</span>
      ) : (
        <Status workflow={w} />
      )}
    </Link>
  );
}

function Status({ workflow }: { workflow: Workflow }) {
  const { label, tone } = WORKFLOW_STATUS[workflow.status];
  return (
    <Badge tone={tone} dot>
      {label}
    </Badge>
  );
}

function Request({ id, onDecided }: { id: number; onDecided: () => void }) {
  const [moving, setMoving] = useState(false);
  const {
    data: w,
    error,
    reload,
  } = useApi<WorkflowDetail>(`/api/workflows/${id}`, moving ? POLL_FAST_MS : POLL_MS);
  if (w && moving !== isMoving(w)) setMoving(isMoving(w));

  return (
    <div className="mx-auto max-w-190 space-y-5 p-4 sm:p-8">
      <Link
        href="/approvals"
        className="flex w-fit items-center gap-2 font-medium text-brand hover:underline lg:hidden"
      >
        <ArrowLeft size={16} aria-hidden /> Danh sách
      </Link>
      {!w ? (
        <Loading error={error} reload={reload} />
      ) : (
        <>
          <div className="space-y-2">
            <h1 className="text-2xl leading-8 break-words">{workflowTitle(w)}</h1>
            <p className="text-secondary">
              {workflowNote(w)}. {w.submitted_by_name} đã kiểm tra và gửi lúc{" "}
              {dateTime(w.submitted_at!)}.
            </p>
            {w.status !== "waiting" && <Status workflow={w} />}
          </div>
          <Card className="space-y-3">
            <h2 className="font-sans text-base font-semibold tracking-normal">
              {w.status === "waiting" ? effectTitle(w) : "Các bước"}
            </h2>
            <ul className="space-y-2.5">
              {w.steps.map((step) => (
                <li key={step.id} className="flex gap-3">
                  <StepMark status={w.status === "waiting" ? "done" : step.status} />
                  <span className="min-w-0 break-words">
                    {w.status === "waiting" ? stepEffect(step) : stepResult(step)}
                    {step.status === "failed" && (
                      <span className="block text-danger">{fileError(step.error)}</span>
                    )}
                    {step.status === "skipped" && (
                      <span className="block text-secondary">Đã bỏ qua: {step.skip_reason}</span>
                    )}
                  </span>
                </li>
              ))}
              {w.status === "waiting" && (
                <li className="flex gap-3">
                  <Check size={18} aria-hidden className="mt-0.5 shrink-0 text-brand" />
                  Ghi từng bước vào nhật ký, kèm tên người duyệt
                </li>
              )}
            </ul>
          </Card>
          <Card className="space-y-3">
            <h2 className="font-sans text-base font-semibold tracking-normal">Căn cứ</h2>
            <Basis workflow={w} />
          </Card>
          {w.can_decide ? (
            <Decide
              key={w.version}
              workflow={w}
              onDone={() => {
                reload();
                onDecided();
              }}
            />
          ) : (
            w.decided_at && (
              <p className="text-secondary">
                {w.decided_by_name} {w.status === "rejected" ? "từ chối" : "duyệt"} lúc{" "}
                {dateTime(w.decided_at)}
                {w.note && `: ${w.note}`}
              </p>
            )
          )}
        </>
      )}
    </div>
  );
}

const effectTitle = (w: Workflow) =>
  w.kind === "offboarding" && w.data.leave_date > todayValue()
    ? `Nếu duyệt, đến ${day(w.data.leave_date)} hệ thống sẽ làm`
    : "Nếu duyệt, hệ thống sẽ làm ngay";

function StepMark({ status }: { status: WorkflowStep["status"] }) {
  const [Icon, color] = {
    done: [Check, "text-brand"] as const,
    failed: [X, "text-danger"] as const,
    pending: [Circle, "text-tertiary"] as const,
    skipped: [Circle, "text-tertiary"] as const,
  }[status];
  return <Icon size={18} aria-hidden className={`mt-0.5 shrink-0 ${color}`} />;
}

function Basis({ workflow: w }: { workflow: WorkflowDetail }) {
  if (w.kind === "onboarding") {
    return (
      <Facts
        items={[
          ["Vị trí", w.data.position],
          ["Phòng ban", w.department],
          ["Ngày bắt đầu", day(w.data.start_date)],
          ["Loại hợp đồng", w.data.contract],
          ["Ghi chú", w.data.note || "–"],
        ]}
      />
    );
  }
  if (w.kind === "offboarding") {
    return (
      <Facts
        items={[
          ["Phòng ban", w.department],
          ["Ngày nghỉ việc", day(w.data.leave_date)],
          ["Lý do", w.data.reason],
          ["Thiết bị cần thu hồi", w.data.equipment.join(", ") || "Chưa ghi"],
          ...leaverFacts(w.leaver),
        ]}
      />
    );
  }
  const levels = Object.entries(w.access?.documents ?? {}) as [Confidentiality, number][];
  return (
    <Facts
      items={[
        ["Người được cấp quyền", `${w.data.person}, ${w.access?.person_department}`],
        ["Lý do", w.data.reason],
        [
          "Sẽ đọc được",
          levels.length
            ? levels
                .map(([level, n]) => `${n} tài liệu ${CONFIDENTIALITY[level].toLowerCase()}`)
                .join(", ")
            : "Phòng chưa có tài liệu riêng",
        ],
        ["Thời hạn", `${w.data.days} ngày kể từ lúc duyệt`],
        [
          "Quyền hiện có",
          w.access?.expires_at ? `Đến ${dateTime(w.access.expires_at)}` : "Chưa có",
        ],
      ]}
    />
  );
}

function Decide({ workflow, onDone }: { workflow: Workflow; onDone: () => void }) {
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();

  async function decide(approve: boolean) {
    const body = { approve, note, version: workflow.version };
    const path = `/api/workflows/${workflow.id}/decision`;
    if (await run(() => api(path, { method: "POST", body }))) onDone();
  }

  return (
    <div className="space-y-4">
      <TextField
        label="Ghi chú (bắt buộc nếu từ chối)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={1_000}
        rows={1}
      />
      {error && <Notice>{error}</Notice>}
      <div className="flex flex-wrap gap-2 max-sm:flex-col">
        <Button variant="primary" icon={Check} busy={busy} onClick={() => void decide(true)}>
          {workflow.kind === "offboarding" ? "Duyệt" : "Duyệt và thực hiện"}
        </Button>
        <Button busy={busy} disabled={!note.trim()} onClick={() => void decide(false)}>
          Từ chối
        </Button>
      </div>
    </div>
  );
}

function Grants() {
  const { data, error, reload } = useApi<Grant[]>("/api/grants");
  const [removing, setRemoving] = useState<Grant | null>(null);
  const { busy, error: failure, run, clearError } = useAction();
  if (!data) return <Loading error={error} reload={reload} />;

  async function remove(grant: Grant) {
    if (!(await run(() => api(`/api/grants/${grant.id}`, { method: "DELETE" })))) return;
    setRemoving(null);
    reload();
  }

  return (
    <div className="space-y-6">
      <PageTitle title="Quyền đọc tài liệu theo từng người">
        Quyền tự hết hạn. Gỡ quyền có hiệu lực ngay.
      </PageTitle>
      {data.length ? (
        <Table head={["Người đọc", "Tài liệu của", "Người duyệt", "Hết hạn", ""]}>
          {data.map((g) => (
            <tr key={g.id}>
              <td>
                <span className="font-medium">{g.person}</span>
                <span className="block text-xs text-secondary">{g.person_department}</span>
              </td>
              <td>{g.department}</td>
              <td>{g.granted_by}</td>
              <td className="whitespace-nowrap">{dateTime(g.expires_at)}</td>
              <td className="text-right">
                <Button
                  variant="link"
                  onClick={() => {
                    clearError();
                    setRemoving(g);
                  }}
                >
                  Gỡ quyền
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty title="Chưa cấp quyền riêng cho ai" />
      )}
      {removing && (
        <Confirm
          title="Gỡ quyền đọc?"
          action="Gỡ quyền"
          busy={busy}
          error={failure}
          onConfirm={() => void remove(removing)}
          onClose={() => setRemoving(null)}
        >
          {removing.person} sẽ không mở được tài liệu {removing.department} nữa.
        </Confirm>
      )}
    </div>
  );
}
