"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ColumnCheck } from "@/components/column-check";
import { Page } from "@/components/page";
import { SheetReport } from "@/components/sheet-report";
import { Empty, Loading } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fileError } from "@/lib/errors";
import type { SheetDetail } from "@/lib/types";

const POLL_MS = 1_500;

export default function SheetPage() {
  const id = Number(useSearchParams().get("id"));
  const [polling, setPolling] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const { data, error, reload } = useApi<SheetDetail>(
    `/api/sheets/${id}`,
    polling ? POLL_MS : undefined,
  );
  const reading = data?.job_status === "queued" || data?.job_status === "processing";
  if (data && polling !== reading) setPolling(reading);

  return (
    <Page title={data?.name ?? "Phân tích bảng tính"}>
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : reading ? (
        <Empty title="Đang đọc bảng tính">Thường chỉ mất vài giây.</Empty>
      ) : data.job_status === "failed" ? (
        <Empty title="Không đọc được bảng tính">{fileError(data.job_error)}</Empty>
      ) : data.report && !choosing ? (
        <SheetReport
          key={JSON.stringify(data.report.options)}
          sheet={data}
          report={data.report}
          reload={reload}
          onChoose={() => setChoosing(true)}
        />
      ) : (
        <ColumnCheck
          sheet={data}
          onDone={() => {
            setChoosing(false);
            reload();
          }}
        />
      )}
    </Page>
  );
}
