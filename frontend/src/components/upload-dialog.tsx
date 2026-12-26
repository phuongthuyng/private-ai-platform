"use client";

import { CircleCheck, CircleX, LoaderCircle, Upload } from "lucide-react";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { bytes } from "@/lib/format";
import type { Department } from "@/lib/types";
import { useApp } from "./app-context";
import { type Scope, ScopeFields } from "./scope-fields";
import { Button, Dialog, DialogActions, SelectField } from "./ui";

const ACCEPT = ".pdf,.docx,.xlsx,.csv,.txt,.md";

interface Item {
  file: File;
  state: "waiting" | "sending" | "done" | "failed";
  error?: string;
}

export function UploadDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { me } = useApp();
  const departments = useApi<Department[]>(me.role === "admin" ? "/api/admin/departments" : null);
  const choices = departments.data ?? [{ id: me.department_id, name: me.department }];
  const [departmentId, setDepartmentId] = useState(me.department_id);
  const [scope, setScope] = useState<Scope>({ company_wide: false, confidentiality: "internal" });
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const busy = items.some((i) => i.state === "sending");
  const remaining = items.filter((i) => i.state === "waiting" || i.state === "failed");

  function add(files: FileList | null) {
    if (busy || !files) return;
    const added = [...files].map((file): Item => {
      const tooLarge = file.size > me.max_upload_mb * 1024 * 1024;
      return tooLarge
        ? { file, state: "failed", error: `File lớn hơn ${me.max_upload_mb} MB` }
        : { file, state: "waiting" };
    });
    setItems((old) => [
      ...old.filter((o) => !added.some((a) => a.file.name === o.file.name)),
      ...added,
    ]);
  }

  async function send() {
    const update = (file: File, change: Partial<Item>) =>
      setItems((all) => all.map((i) => (i.file === file ? { ...i, ...change } : i)));
    for (const { file } of remaining) {
      update(file, { state: "sending", error: undefined });
      const body = new FormData();
      body.set("file", file);
      body.set("department_id", String(departmentId));
      body.set("company_wide", String(scope.company_wide));
      body.set("confidentiality", scope.confidentiality);
      try {
        await api("/api/documents", { method: "POST", body });
        update(file, { state: "done" });
      } catch (e) {
        update(file, { state: "failed", error: errorText(e) });
      }
    }
    onDone();
  }

  const finished = items.length > 0 && items.every((i) => i.state === "done");
  return (
    <Dialog title="Tải tài liệu lên" onClose={onClose}>
      <div className="space-y-5">
        <p className="text-secondary">
          Hệ thống đọc chữ trong file để trợ lý AI trả lời. File trùng tên trong cùng phòng ban sẽ
          thành phiên bản mới.
        </p>
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            add(e.dataTransfer.files);
          }}
          className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-brand p-6 text-center focus-within:outline-2 focus-within:outline-focus ${
            dragging ? "bg-muted" : "bg-brand-subtle"
          }`}
        >
          <span className="grid size-11 place-items-center rounded-full bg-surface text-brand">
            <Upload size={20} aria-hidden />
          </span>
          <span className="font-medium">Thả file vào đây hoặc bấm để chọn</span>
          <span className="text-xs text-secondary">
            PDF, DOCX, XLSX, CSV, TXT, MD · tối đa {me.max_upload_mb} MB mỗi file
          </span>
          <input
            type="file"
            multiple
            accept={ACCEPT}
            disabled={busy}
            onChange={(e) => {
              add(e.target.files);
              e.target.value = "";
            }}
            className="sr-only"
          />
        </label>
        {items.length > 0 && (
          <ul className="max-h-40 space-y-2 overflow-y-auto" aria-live="polite">
            {items.map(({ file, state, error }) => (
              <li key={file.name} className="flex items-start gap-2">
                {state === "done" && (
                  <CircleCheck size={18} aria-label="Đã tải lên" className="mt-0.5 text-success" />
                )}
                {state === "failed" && (
                  <CircleX size={18} aria-label="Lỗi" className="mt-0.5 shrink-0 text-danger" />
                )}
                {state === "sending" && (
                  <LoaderCircle
                    size={18}
                    aria-label="Đang tải lên"
                    className="mt-0.5 animate-spin text-brand"
                  />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{file.name}</span>
                  {error && <span className="block text-xs text-danger">{error}</span>}
                </span>
                <span className="font-mono text-xs text-tertiary">{bytes(file.size)}</span>
              </li>
            ))}
          </ul>
        )}
        <SelectField
          label="Phòng ban sở hữu"
          value={departmentId}
          disabled={me.role !== "admin"}
          onChange={(e) => setDepartmentId(Number(e.target.value))}
        >
          {choices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </SelectField>
        <ScopeFields
          scope={scope}
          onChange={setScope}
          department={choices.find((d) => d.id === departmentId)?.name}
        />
        <DialogActions>
          <Button onClick={onClose}>{finished ? "Đóng" : "Hủy"}</Button>
          {!finished && (
            <Button
              variant="primary"
              icon={Upload}
              busy={busy}
              disabled={!remaining.length}
              onClick={() => void send()}
            >
              Tải lên
            </Button>
          )}
        </DialogActions>
      </div>
    </Dialog>
  );
}
