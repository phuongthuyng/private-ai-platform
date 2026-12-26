"use client";

import { Building2, Download, Lock, RefreshCw, Sparkles, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-context";
import { Page } from "@/components/page";
import { type Scope, ScopeFields } from "@/components/scope-fields";
import {
  Badge,
  Button,
  Confirm,
  Dialog,
  DialogActions,
  Empty,
  Loading,
  Notice,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { canManage, isPending, STATUS } from "@/lib/documents";
import { fileError } from "@/lib/errors";
import { bytes, CONFIDENTIALITY, dateTime } from "@/lib/format";
import type { Doc, Passage } from "@/lib/types";

const POLL_MS = 4_000;

export default function DocumentPage() {
  const params = useSearchParams();
  const id = Number(params.get("id"));
  const [polling, setPolling] = useState(false);
  const { data, error, reload } = useApi<Doc>(
    `/api/documents/${id}`,
    polling ? POLL_MS : undefined,
  );
  if (data && polling !== isPending(data)) setPolling(isPending(data));

  if (!data) {
    return (
      <Page title="Tài liệu">
        <Loading error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page title={data.name} plain>
      <div className="flex min-h-0 flex-1 max-lg:flex-col max-lg:overflow-y-auto">
        <div className="min-w-0 flex-1 bg-canvas p-4 sm:p-8 lg:overflow-y-auto">
          {!data.readable ? (
            <Empty title="Bạn không có quyền xem nội dung">
              Tài liệu thuộc phòng {data.department}. Quản trị viên quản lý được tài liệu nhưng
              không đọc được nội dung ngoài quyền của phòng mình.
            </Empty>
          ) : data.chunks > 0 ? (
            // A new version has new passages, so load them again once it is ready.
            <Text key={data.updated_at} id={id} target={Number(params.get("p"))} />
          ) : (
            <Empty title={data.status === "failed" ? "Không đọc được file" : "Đang xử lý"}>
              {data.status === "failed"
                ? fileError(data.error)
                : "Nội dung sẽ hiện ra khi hệ thống đọc xong file."}
            </Empty>
          )}
        </div>
        <Details document={data} reload={reload} />
      </div>
    </Page>
  );
}

function Text({ id, target }: { id: number; target: number }) {
  const { data, error, reload } = useApi<Passage[]>(`/api/documents/${id}/text`);
  const marked = useRef<HTMLElement>(null);
  // The braces matter: scrollIntoView returns a promise in newer browsers, and
  // React would call it as the cleanup.
  useEffect(() => {
    marked.current?.scrollIntoView({ block: "center" });
  }, [data]);
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <div className="mx-auto max-w-160 space-y-4">
      <p className="text-center text-xs text-secondary">
        Nội dung chữ mà trợ lý AI đọc được từ file, chia thành {data.length} đoạn.
      </p>
      {target > 0 && !data.some((p) => p.id === target) && (
        <Notice tone="warning">
          Đoạn được trích không còn trong bản hiện tại, có thể tài liệu đã được cập nhật.
        </Notice>
      )}
      <div className="space-y-1 rounded-sm bg-surface p-4 shadow-md sm:p-10">
        {data.map((p) => (
          <section
            key={p.id}
            ref={p.id === target ? marked : undefined}
            aria-current={p.id === target || undefined}
            className={`rounded-sm p-2 ${p.id === target ? "bg-accent/70" : ""}`}
          >
            <p
              className={`text-[11px] ${p.id === target ? "text-on-accent" : "text-tertiary"}`}
            >
              {p.location}
            </p>
            <p className="break-words whitespace-pre-line">{p.content}</p>
          </section>
        ))}
      </div>
    </div>
  );
}

function Details({ document: d, reload }: { document: Doc; reload: () => void }) {
  const { me } = useApp();
  const router = useRouter();
  const { busy, error, run, clearError } = useAction();
  const [open, setOpen] = useState<"scope" | "delete" | null>(null);
  const [scope, setScope] = useState<Scope>(d);
  const manage = canManage(me, d);
  const status = STATUS[d.status];
  const path = `/api/documents/${d.id}`;

  function show(dialog: typeof open) {
    clearError();
    setScope({ company_wide: d.company_wide, confidentiality: d.confidentiality });
    setOpen(dialog);
  }
  async function saveScope() {
    if (await run(() => api(path, { method: "PATCH", body: scope }))) {
      setOpen(null);
      reload();
    }
  }
  async function retry() {
    if (await run(() => api(`${path}/retry`, { method: "POST" }))) reload();
  }
  async function remove() {
    if (await run(() => api(path, { method: "DELETE" }))) router.replace("/documents");
  }

  const facts = [
    ["Phòng ban", d.department],
    ["Phiên bản", `${d.version} · ${dateTime(d.updated_at)}`],
    ["Dung lượng", bytes(d.size)],
    ["Số đoạn", String(d.chunks)],
    d.source ? ["Đồng bộ từ", d.source] : ["Người tải lên", d.uploaded_by ?? "–"],
  ];
  return (
    <aside className="flex w-full shrink-0 flex-col gap-6 p-6 lg:w-80 lg:overflow-y-auto lg:border-l">
      <div className="space-y-2">
        <h1 className="text-xl leading-7 break-words">{d.name.replace(/\.\w+$/, "")}</h1>
        <div className="flex flex-wrap gap-2">
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
          <Badge>{CONFIDENTIALITY[d.confidentiality]}</Badge>
        </div>
      </div>
      {d.status === "failed" && (
        <Notice title={fileError(d.error)}>
          {d.chunks > 0 && "Trợ lý vẫn trả lời theo bản trước đó."}
        </Notice>
      )}
      <dl className="space-y-2.5">
        {facts.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-4">
            <dt className="shrink-0 text-secondary">{name}</dt>
            <dd className="min-w-0 text-right font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-3 border-t pt-5">
        <h2 className="font-sans text-base tracking-normal">Ai được xem</h2>
        <Reader icon={Building2} name={`Phòng ${d.department}`} note="Phòng sở hữu tài liệu" />
        {d.company_wide ? (
          <Reader icon={Users} name="Toàn công ty" note="Xem và hỏi trợ lý AI" />
        ) : (
          <Reader icon={Users} name="Phòng được cấp quyền" note="Do quản trị viên thiết lập" />
        )}
      </div>
      <div className="mt-auto space-y-2">
        {error && !open && <Notice>{error}</Notice>}
        {d.readable && d.chunks > 0 && (
          <Link
            href="/"
            className="flex min-h-9 items-center justify-center gap-2 rounded-md bg-brand font-medium text-on-brand hover:bg-brand-hover"
          >
            <Sparkles size={16} aria-hidden /> Hỏi trợ lý AI
          </Link>
        )}
        {d.readable && (
          <a
            href={`${path}/file`}
            className="flex min-h-9 items-center justify-center gap-2 rounded-md border border-strong font-medium hover:bg-canvas"
          >
            <Download size={16} aria-hidden /> Tải file gốc
          </a>
        )}
        {manage && (
          <>
            {d.status === "failed" && (
              <Button icon={RefreshCw} busy={busy} onClick={() => void retry()} className="w-full">
                Xử lý lại
              </Button>
            )}
            <Button icon={Lock} onClick={() => show("scope")} className="w-full">
              Đổi quyền xem
            </Button>
            {!d.source_id && (
              <Button
                icon={Trash2}
                onClick={() => show("delete")}
                className="w-full text-danger"
              >
                Xóa tài liệu
              </Button>
            )}
          </>
        )}
      </div>
      {open === "scope" && (
        <Dialog title="Đổi quyền xem" onClose={() => setOpen(null)}>
          <div className="space-y-5">
            <ScopeFields scope={scope} onChange={setScope} department={d.department} />
            <p className="text-xs text-secondary">
              Có hiệu lực ngay từ câu hỏi tiếp theo và được ghi vào nhật ký.
            </p>
            {error && <Notice>{error}</Notice>}
            <DialogActions>
              <Button onClick={() => setOpen(null)}>Hủy</Button>
              <Button variant="primary" busy={busy} onClick={() => void saveScope()}>
                Lưu
              </Button>
            </DialogActions>
          </div>
        </Dialog>
      )}
      {open === "delete" && (
        <Confirm
          title="Xóa tài liệu?"
          action="Xóa"
          busy={busy}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setOpen(null)}
        >
          “{d.name}” và mọi phiên bản sẽ bị xóa vĩnh viễn. Trợ lý AI không còn trả lời từ tài liệu
          này.
        </Confirm>
      )}
    </aside>
  );
}

function Reader({
  icon: Icon,
  name,
  note,
}: {
  icon: typeof Users;
  name: string;
  note: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-brand-subtle text-brand">
        <Icon size={18} aria-hidden />
      </span>
      <span>
        <span className="block font-medium">{name}</span>
        <span className="block text-xs text-secondary">{note}</span>
      </span>
    </div>
  );
}
