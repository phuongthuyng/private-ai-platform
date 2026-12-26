"use client";

import { CircleCheck, Clock, Database, FileText, Lock, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/components/app-context";
import { Page, PageTitle } from "@/components/page";
import { Badge, Button, Empty, Loading, Notice, SearchInput, Select, Stat } from "@/components/ui";
import { UploadDialog } from "@/components/upload-dialog";
import { useApi } from "@/lib/api";
import { canUpload, isPending, STATUS } from "@/lib/documents";
import { fileError } from "@/lib/errors";
import { ago, bytes, CONFIDENTIALITY, matches, number } from "@/lib/format";
import type { Doc } from "@/lib/types";

const POLL_MS = 4_000;
const NONE: Doc[] = [];

export default function DocumentsPage() {
  const { me } = useApp();
  const [polling, setPolling] = useState(false);
  const {
    data,
    error,
    reload,
  } = useApi<Doc[]>("/api/documents", polling ? POLL_MS : undefined);
  const documents = data ?? NONE;
  const pending = documents.filter(isPending);
  if (data && polling !== pending.length > 0) setPolling(pending.length > 0);

  const [uploading, setUploading] = useState(false);
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState("");

  const failed = documents.filter((d) => d.status === "failed");
  const shared = documents.filter((d) => d.company_wide);
  const departments = [...new Set(documents.map((d) => d.department))].sort();
  const tabs = [
    { id: "all", label: "Tất cả", items: documents },
    ...departments.map((name) => ({
      id: `d:${name}`,
      label: name,
      items: documents.filter((d) => d.department === name),
    })),
    { id: "shared", label: "Toàn công ty", items: shared },
    ...(pending.length ? [{ id: "pending", label: "Đang xử lý", items: pending }] : []),
    ...(failed.length ? [{ id: "failed", label: "Lỗi", items: failed }] : []),
  ];
  const extension = (d: Doc) => d.name.split(".").at(-1)!.toUpperCase();
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  const shown = current.items.filter(
    (d) => matches(d.name, query) && (!format || extension(d) === format),
  );
  const ready = documents.filter((d) => d.status === "indexed").length;

  return (
    <Page title="Tài liệu">
      <PageTitle
        title="Thư viện tài liệu"
        actions={
          canUpload(me) && (
            <Button variant="primary" icon={Upload} onClick={() => setUploading(true)}>
              Tải tài liệu lên
            </Button>
          )
        }
      >
        {me.role === "admin"
          ? "Quản trị viên thấy tên mọi tài liệu, nhưng chỉ mở được tài liệu phòng mình có quyền xem."
          : "Những tài liệu bạn được xem. Trợ lý AI chỉ trả lời từ các tài liệu này."}
      </PageTitle>

      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        <>
          {!!error && <Notice>Không cập nhật được danh sách, đang hiện dữ liệu cũ.</Notice>}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <Stat label="Tổng tài liệu" value={number(documents.length)} icon={FileText} />
            <Stat
              label="Sẵn sàng để hỏi"
              value={number(ready)}
              note={
                documents.length ? `${Math.round((ready / documents.length) * 100)}% tài liệu` : ""
              }
              icon={CircleCheck}
            />
            <Stat
              label="Đang xử lý"
              value={number(pending.length)}
              note={failed.length ? `${failed.length} tài liệu bị lỗi` : "Không có lỗi"}
              icon={Clock}
            />
            <Stat
              label="Dung lượng"
              value={bytes(documents.reduce((sum, d) => sum + d.size, 0))}
              icon={Database}
            />
          </div>

          <div role="tablist" aria-label="Nhóm tài liệu" className="flex gap-6 overflow-x-auto border-b">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={t === current}
                onClick={() => setTab(t.id)}
                className={`border-b-2 px-1 py-2 whitespace-nowrap ${
                  t === current
                    ? "border-brand font-medium text-brand"
                    : "border-transparent text-secondary"
                }`}
              >
                {t.label} ({t.items.length})
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-3">
            <SearchInput value={query} onChange={setQuery} label="Tìm theo tên tài liệu" />
            <Select
              aria-label="Định dạng"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              className="w-48"
            >
              <option value="">Mọi định dạng</option>
              {[...new Set(documents.map(extension))].sort().map((name) => (
                <option key={name}>{name}</option>
              ))}
            </Select>
          </div>

          {shown.length ? (
            <ul className="space-y-2">
              {shown.map((d) => (
                <Row key={d.id} document={d} />
              ))}
            </ul>
          ) : (
            <Empty title={documents.length ? "Không có tài liệu phù hợp" : "Chưa có tài liệu nào"}>
              {documents.length
                ? "Thử bỏ bớt điều kiện lọc."
                : canUpload(me)
                  ? "Tải file đầu tiên lên để trợ lý AI có thể trả lời."
                  : "Trưởng phòng hoặc IT sẽ tải tài liệu lên."}
            </Empty>
          )}
        </>
      )}
      {uploading && <UploadDialog onClose={() => setUploading(false)} onDone={reload} />}
    </Page>
  );
}

function Row({ document: d }: { document: Doc }) {
  const status = STATUS[d.status];
  return (
    <li>
      <Link
        href={`/documents/view?id=${d.id}`}
        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-3 hover:bg-canvas"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-md bg-subtle text-secondary">
          {d.readable ? (
            <FileText size={18} aria-hidden />
          ) : (
            <Lock size={18} aria-label="Không có quyền xem nội dung" />
          )}
        </span>
        <span className="min-w-48 flex-1">
          <span className="block font-medium break-words">{d.name}</span>
          <span className="block text-xs text-secondary">
            {d.status === "failed"
              ? fileError(d.error)
              : `${bytes(d.size)} · bản ${d.version} · cập nhật ${ago(d.updated_at)}`}
          </span>
        </span>
        <span className="flex flex-wrap gap-2">
          {(d.confidentiality === "confidential" || d.confidentiality === "secret") && (
            <Badge tone="warning">{CONFIDENTIALITY[d.confidentiality]}</Badge>
          )}
          <Badge tone="brand">{d.company_wide ? "Toàn công ty" : d.department}</Badge>
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
        </span>
      </Link>
    </li>
  );
}
