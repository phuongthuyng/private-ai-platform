"use client";

import { ChevronDown, CircleAlert, type LucideIcon, Search, X } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { errorText } from "@/lib/errors";
import { initials } from "@/lib/format";

const BUTTONS = {
  primary: "bg-brand text-on-brand hover:bg-brand-hover",
  secondary: "border border-strong bg-surface hover:bg-canvas",
  danger: "bg-danger text-on-brand hover:bg-danger-hover",
  link: "px-1! text-brand hover:underline",
};

export function Button({
  variant = "secondary",
  icon: Icon,
  busy,
  children,
  className = "",
  ...props
}: ComponentProps<"button"> & {
  variant?: keyof typeof BUTTONS;
  icon?: LucideIcon;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={busy || props.disabled}
      className={`inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-md px-4 py-1.5 font-medium transition-colors disabled:opacity-50 ${BUTTONS[variant]} ${className}`}
    >
      {Icon && <Icon size={16} aria-hidden />}
      {children}
    </button>
  );
}

export function IconButton({
  icon: Icon,
  label,
  className = "",
  ...props
}: ComponentProps<"button"> & { icon: LucideIcon; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={`inline-grid size-9 shrink-0 place-items-center rounded-md text-secondary transition-colors hover:bg-subtle hover:text-primary disabled:opacity-40 ${className}`}
    >
      <Icon size={18} aria-hidden />
    </button>
  );
}

const CONTROL =
  "w-full rounded-md border border-strong bg-surface px-3 py-2 placeholder:text-tertiary focus:border-brand focus:outline-3 focus:outline-offset-0 focus:outline-focus/30 disabled:bg-canvas disabled:text-tertiary";

function Labelled({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-xs text-tertiary">{hint}</p>}
    </div>
  );
}

export function Field({
  label,
  hint,
  ...props
}: ComponentProps<"input"> & { label: string; hint?: string }) {
  return (
    <Labelled label={label} hint={hint}>
      {(id) => <input id={id} {...props} className={CONTROL} />}
    </Labelled>
  );
}

export function TextField({
  label,
  hint,
  ...props
}: ComponentProps<"textarea"> & { label: string; hint?: string }) {
  return (
    <Labelled label={label} hint={hint}>
      {(id) => <textarea id={id} rows={4} {...props} className={`${CONTROL} field-sizing-content`} />}
    </Labelled>
  );
}

export function Select({ className = "", ...props }: ComponentProps<"select">) {
  return (
    <span className={`relative block ${className}`}>
      <select {...props} className={`${CONTROL} appearance-none truncate pr-9`} />
      <ChevronDown
        size={16}
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-secondary"
      />
    </span>
  );
}

export function SelectField({
  label,
  hint,
  ...props
}: ComponentProps<"select"> & { label: string; hint?: string }) {
  return (
    <Labelled label={label} hint={hint}>
      {(id) => <Select id={id} {...props} />}
    </Labelled>
  );
}

export function Checkbox({ label, ...props }: ComponentProps<"input"> & { label: string }) {
  return (
    <label className="flex w-fit items-center gap-2.5 has-disabled:text-tertiary">
      <input type="checkbox" {...props} className="size-4 accent-[#1f7d37]" />
      {label}
    </label>
  );
}

const TONES = {
  neutral: ["bg-subtle text-secondary", "bg-muted"],
  brand: ["bg-brand-subtle text-brand", "bg-brand"],
  success: ["bg-success-subtle text-success", "bg-status-success"],
  warning: ["bg-warning-subtle text-warning", "bg-status-warning"],
  danger: ["bg-danger-subtle text-danger", "bg-danger"],
  info: ["bg-info-subtle text-info", "bg-status-info"],
};
export type Tone = keyof typeof TONES;

export function Badge({
  tone = "neutral",
  dot,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  children: ReactNode;
}) {
  const [text, mark] = TONES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${text}`}
    >
      {dot && <span className={`size-1.5 rounded-full ${mark}`} aria-hidden />}
      {children}
    </span>
  );
}

export function Notice({
  tone = "danger",
  title,
  children,
}: {
  tone?: "danger" | "warning";
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div role="alert" className={`flex gap-3 rounded-md px-4 py-3 ${TONES[tone][0]}`}>
      <CircleAlert size={18} aria-hidden className="mt-0.5 shrink-0" />
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        {children}
      </div>
    </div>
  );
}

/** What to show in place of data that is still loading or could not be loaded. */
export function Loading({ error, reload }: { error?: unknown; reload?: () => void }) {
  if (!error) {
    return (
      <p role="status" className="py-12 text-center text-tertiary">
        Đang tải…
      </p>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-center">
      <p className="text-danger">{errorText(error)}</p>
      {reload && <Button onClick={reload}>Thử lại</Button>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-strong px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <p className="mt-1 text-secondary">{children}</p>}
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-subtle text-xs font-semibold text-brand"
    >
      {initials(name)}
    </span>
  );
}

export function Card({ className = "", ...props }: ComponentProps<"section">) {
  return <section {...props} className={`rounded-lg border bg-surface p-5 ${className}`} />;
}

export function Stat({
  label,
  value,
  note,
  icon: Icon,
}: {
  label: string;
  value: string;
  note?: string;
  icon: LucideIcon;
}) {
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2 text-secondary">
        {label}
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-brand-subtle text-brand">
          <Icon size={16} aria-hidden />
        </span>
      </div>
      <p className="font-display text-3xl font-semibold tracking-tight">{value}</p>
      {note && <p className="text-xs text-tertiary">{note}</p>}
    </Card>
  );
}

/** `value` of 1 fills the bar. */
export function Bar({
  label,
  note,
  value,
  warning,
}: {
  label: string;
  note: string;
  value: number;
  warning?: boolean;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-3 text-xs">
        <span className="font-medium">{label}</span>
        <span className="font-mono text-secondary">{note}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
        <div
          className={`h-full rounded-full ${warning ? "bg-status-warning" : "bg-brand"}`}
          style={{ width: `${Math.min(100, value * 100)}%` }}
        />
      </div>
    </div>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-180 text-left">
        <thead className="bg-canvas text-xs text-secondary">
          <tr>
            {head.map((title, i) => (
              <th key={i} scope="col" className="px-4 py-2.5 font-medium">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_td]:px-4 [&_td]:py-3 [&_tr]:border-t">{children}</tbody>
      </table>
    </div>
  );
}

/** Mount it to open it. The browser keeps focus inside and closes it on Escape. */
export function Dialog({
  title,
  onClose,
  children,
  className = "max-w-lg",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    // The browser would focus the close button, which comes first.
    dialog?.querySelector<HTMLElement>("input:not([type=file]), select, textarea")?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        // A file input inside the dialog also fires "cancel".
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      className={`m-auto w-[calc(100%-2rem)] rounded-xl bg-surface p-6 text-primary shadow-xl ${className}`}
    >
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 id={id} className="text-xl leading-7">
          {title}
        </h2>
        <IconButton icon={X} label="Đóng" onClick={onClose} className="-mt-1 -mr-2" />
      </div>
      {children}
    </dialog>
  );
}

export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2 pt-2">{children}</div>;
}

export function Confirm({
  title,
  action,
  children,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  action: string;
  children: ReactNode;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-secondary">{children}</p>
        {error && <Notice>{error}</Notice>}
        <DialogActions>
          <Button onClick={onClose}>Hủy</Button>
          <Button variant="danger" busy={busy} onClick={onConfirm}>
            {action}
          </Button>
        </DialogActions>
      </div>
    </Dialog>
  );
}

export function Secret({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1.5">
      <p className="font-medium">{label}</p>
      <div className="flex gap-2">
        <code className="min-w-0 flex-1 rounded-md bg-subtle px-3 py-2 font-mono break-all select-all">
          {value}
        </code>
        {/* The clipboard is only available over HTTPS or on localhost. */}
        {typeof navigator !== "undefined" && navigator.clipboard && (
          <Button
            onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}
          >
            {copied ? "Đã chép" : "Sao chép"}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Filters above a list, each with the number of items it shows. */
export function Pills<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { id: T; label: string; count?: number }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={item.id === value}
          onClick={() => onChange(item.id)}
          className={`min-h-9 rounded-full border px-4 font-medium ${
            item.id === value
              ? "border-brand bg-brand-subtle text-brand"
              : "bg-surface text-secondary hover:bg-canvas"
          }`}
        >
          {item.label}
          {item.count !== undefined && ` (${item.count})`}
        </button>
      ))}
    </div>
  );
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="space-y-2.5">
      {items.map(([name, value]) => (
        <div key={name} className="flex justify-between gap-4">
          <dt className="shrink-0 text-secondary">{name}</dt>
          <dd className="min-w-0 text-right font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SearchInput({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <span className="relative w-full max-w-80">
      <Search
        size={16}
        aria-hidden
        className="absolute top-1/2 left-3 -translate-y-1/2 text-tertiary"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        placeholder={label}
        className="w-full rounded-md border border-strong py-2 pr-3 pl-9 placeholder:text-tertiary"
      />
    </span>
  );
}
