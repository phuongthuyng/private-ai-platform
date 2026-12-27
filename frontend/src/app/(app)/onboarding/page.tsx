"use client";

import { UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { EmployeeFields, readEmployee } from "@/components/employee-fields";
import { Page, PageTitle } from "@/components/page";
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  Empty,
  Loading,
  Notice,
  Table,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { day } from "@/lib/format";
import type { NewEmployee, Workflow } from "@/lib/types";
import { isPlanning, WORKFLOW_STATUS, workflowCode } from "@/lib/workflows";

const POLL_MS = 15_000;
type Onboarding = Workflow & { data: NewEmployee };

export default function OnboardingPage() {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useApi<Onboarding[]>(
    "/api/workflows?scope=onboarding",
    POLL_MS,
  );
  return (
    <Page title="Nhân viên mới">
      <PageTitle
        title="Nhân viên mới"
        actions={
          <Button variant="primary" icon={UserPlus} onClick={() => setAdding(true)}>
            Thêm nhân viên mới
          </Button>
        }
      >
        AI lập danh sách việc từ ghi chú. Không việc nào chạy khi trưởng phòng chưa duyệt.
      </PageTitle>
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        <>
          {!!error && <Notice>Không cập nhật được danh sách, đang hiện dữ liệu cũ.</Notice>}
          {data.length ? (
            <Table head={["Mã", "Nhân viên", "Phòng ban", "Bắt đầu", "Tiến độ", "Trạng thái"]}>
              {data.map((w) => {
                const href = `/onboarding/view?id=${w.id}`;
                const { label, tone } = WORKFLOW_STATUS[w.status];
                return (
                  <tr
                    key={w.id}
                    onClick={() => router.push(href)}
                    className="cursor-pointer hover:bg-canvas"
                  >
                    <td className="font-mono text-xs whitespace-nowrap">{workflowCode(w.id)}</td>
                    <td>
                      <Link
                        href={href}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium hover:underline"
                      >
                        {w.data.full_name}
                      </Link>
                      <span className="block text-xs text-secondary">{w.data.position}</span>
                    </td>
                    <td>{w.department}</td>
                    <td className="whitespace-nowrap">{day(w.data.start_date)}</td>
                    <td className="whitespace-nowrap">
                      {w.step_count ? `${w.steps_finished}/${w.step_count} bước` : "–"}
                    </td>
                    <td>
                      <Badge tone={tone} dot>
                        {isPlanning(w) ? "AI đang đọc" : label}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </Table>
          ) : (
            <Empty title="Chưa có quy trình nào">
              Thêm nhân viên mới để tạo tài khoản, xin quyền và báo IT chuẩn bị máy.
            </Empty>
          )}
        </>
      )}
      {adding && (
        <AddDialog
          onClose={() => setAdding(false)}
          onDone={(id) => router.push(`/onboarding/view?id=${id}`)}
        />
      )}
    </Page>
  );
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const departments = useApi<{ id: number; name: string }[]>("/api/workflows/departments");
  const { busy, error, run } = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = readEmployee(new FormData(event.currentTarget));
    await run(async () => {
      onDone((await api<{ id: number }>("/api/onboarding", { method: "POST", body })).id);
    });
  }

  return (
    <Dialog title="Thêm nhân viên mới" onClose={onClose} className="max-w-2xl">
      {!departments.data ? (
        <Loading error={departments.error} reload={departments.reload} />
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <EmployeeFields departments={departments.data} />
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button onClick={onClose}>Hủy</Button>
            <Button type="submit" variant="primary" busy={busy}>
              Lập danh sách việc
            </Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}
