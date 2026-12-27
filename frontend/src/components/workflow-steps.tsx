import { Check, RefreshCw } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { api, useAction } from "@/lib/api";
import type { WorkflowStep } from "@/lib/types";
import {
  Badge,
  Button,
  Confirm,
  Dialog,
  DialogActions,
  Field,
  Notice,
  TextField,
  type Tone,
} from "./ui";

export type State = "done" | "running" | "waiting" | "failed" | "pending" | "skipped";
const STATES: Record<State, { label: string; tone: Tone; mark: string }> = {
  done: { label: "Xong", tone: "success", mark: "bg-brand text-on-brand" },
  running: { label: "Đang chạy", tone: "info", mark: "bg-brand-subtle text-brand" },
  waiting: { label: "Đang chờ", tone: "warning", mark: "bg-brand-subtle text-brand" },
  failed: { label: "Bị lỗi", tone: "danger", mark: "bg-danger text-on-brand" },
  pending: { label: "Chưa chạy", tone: "neutral", mark: "bg-subtle text-secondary" },
  skipped: { label: "Bỏ qua", tone: "warning", mark: "bg-subtle text-secondary" },
};

export function Step({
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

export function Fix({
  id,
  step,
  canSkip = true,
  onDone,
}: {
  id: number;
  step: WorkflowStep;
  canSkip?: boolean;
  onDone: () => void;
}) {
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
        {canSkip && <Button onClick={() => show("skip")}>Bỏ qua bước này</Button>}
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
export function Interrupted({ id, onDone }: { id: number; onDone: () => void }) {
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

export function Stop({
  id,
  label = "Dừng quy trình",
  children,
  onDone,
}: {
  id: number;
  label?: string;
  children: ReactNode;
  onDone: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useAction();
  async function stop() {
    if (!(await run(() => api(`/api/workflows/${id}/stop`, { method: "POST" })))) return;
    setAsking(false);
    onDone();
  }
  return (
    <>
      <Button onClick={() => setAsking(true)}>{label}</Button>
      {asking && (
        <Confirm
          title={`${label}?`}
          action="Dừng"
          busy={busy}
          error={error}
          onConfirm={() => void stop()}
          onClose={() => setAsking(false)}
        >
          {children}
        </Confirm>
      )}
    </>
  );
}
