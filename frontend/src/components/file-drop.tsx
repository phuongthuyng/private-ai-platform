"use client";

import { CircleCheck, CircleX, LoaderCircle, Upload } from "lucide-react";
import { useState } from "react";
import { errorText } from "@/lib/errors";
import { bytes } from "@/lib/format";
import { useApp } from "./app-context";

interface Item {
  file: File;
  state: "waiting" | "sending" | "done" | "failed";
  error?: string;
}

/** Collects files and sends them one after the other. */
export function useUpload(send: (file: File) => Promise<unknown>) {
  const { me } = useApp();
  const [items, setItems] = useState<Item[]>([]);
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

  async function run() {
    const update = (file: File, change: Partial<Item>) =>
      setItems((all) => all.map((i) => (i.file === file ? { ...i, ...change } : i)));
    let failed = 0;
    for (const { file } of remaining) {
      update(file, { state: "sending", error: undefined });
      try {
        await send(file);
        update(file, { state: "done" });
      } catch (e) {
        failed += 1;
        update(file, { state: "failed", error: errorText(e) });
      }
    }
    return failed === 0;
  }

  const finished = items.length > 0 && items.every((i) => i.state === "done");
  return { items, add, run, busy, remaining, finished };
}

export function FileDrop({
  upload: { items, add, busy },
  accept,
  multiple = true,
}: {
  upload: ReturnType<typeof useUpload>;
  /** Extensions, as in ".pdf,.jpg". */
  accept: string;
  multiple?: boolean;
}) {
  const { me } = useApp();
  const [dragging, setDragging] = useState(false);
  const formats = accept.replaceAll(".", "").replaceAll(",", ", ").toUpperCase();
  return (
    <>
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
          {formats} · tối đa {me.max_upload_mb} MB mỗi file
        </span>
        <input
          type="file"
          multiple={multiple}
          accept={accept}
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
    </>
  );
}
