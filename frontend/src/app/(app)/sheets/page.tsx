"use client";

import { FileSpreadsheet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { FileDrop, useUpload } from "@/components/file-drop";
import { Page, PageTitle } from "@/components/page";
import { Badge, Button, Card, Loading } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { fileError } from "@/lib/errors";
import { ago, month, number } from "@/lib/format";
import type { SheetFile } from "@/lib/types";

export default function SheetsPage() {
  const router = useRouter();
  const { data, error, reload } = useApi<SheetFile[]>("/api/sheets");
  const created = useRef(0);
  const upload = useUpload(async (file) => {
    const body = new FormData();
    body.set("file", file);
    created.current = (await api<SheetFile>("/api/sheets", { method: "POST", body })).id;
  });

  return (
    <Page title="Phân tích bảng tính">
      <PageTitle title="Biến bảng tính thành báo cáo">
        Hệ thống tính mọi con số, AI chỉ viết nhận xét. Chỉ người tải lên xem được file và báo cáo.
      </PageTitle>
      <Card className="max-w-2xl space-y-4">
        <FileDrop upload={upload} accept=".xlsx,.csv" multiple={false} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-tertiary">
            Dòng đầu của bảng là tên cột. Tối đa 20.000 dòng.
          </p>
          <Button
            variant="primary"
            busy={upload.busy}
            disabled={!upload.remaining.length}
            onClick={() =>
              void upload
                .run()
                .then((sent) => (sent ? router.push(`/sheets/view?id=${created.current}`) : reload()))
            }
          >
            Đọc bảng tính
          </Button>
        </div>
      </Card>
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        data.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-sans text-base tracking-normal">File của tôi</h2>
            <ul className="space-y-2">
              {data.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/sheets/view?id=${s.id}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-3 hover:bg-canvas"
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-md bg-subtle text-secondary">
                      <FileSpreadsheet size={18} aria-hidden />
                    </span>
                    <span className="min-w-48 flex-1">
                      <span className="block font-medium break-words">{s.name}</span>
                      <span className="block text-xs text-secondary">
                        {s.job_status === "failed"
                          ? fileError(s.job_error)
                          : `${number(s.row_count)} dòng · tải lên ${ago(s.created_at)}`}
                      </span>
                    </span>
                    {s.has_report && (
                      <Badge tone="brand">
                        {s.month ? `Báo cáo tháng ${month(s.month)}` : "Có báo cáo"}
                      </Badge>
                    )}
                    <Badge tone={s.saved ? "success" : "neutral"}>
                      {s.saved ? "Đã lưu" : "Tự xóa sau 1 ngày"}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )
      )}
    </Page>
  );
}
