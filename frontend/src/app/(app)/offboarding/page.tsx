"use client";

import { UserMinus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { LeavingFields, readLeaving } from "@/components/leaving";
import { Page, PageTitle } from "@/components/page";
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  Empty,
  Loading,
  Notice,
  SelectField,
  Table,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { day } from "@/lib/format";
import type { Leaving, Workflow } from "@/lib/types";
import { isOverdue, WORKFLOW_STATUS, workflowCode } from "@/lib/workflows";

const POLL_MS = 15_000;
type Offboarding = Workflow & { data: Leaving };

export default function OffboardingPage() {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useApi<Offboarding[]>(
    "/api/workflows?scope=offboarding",
    POLL_MS,
  );
  return (
    <Page title="Nhân viên nghỉ việc">
      <PageTitle
        title="Nhân viên nghỉ việc"
        actions={
          <Button variant="primary" icon={UserMinus} onClick={() => setAdding(true)}>
            Báo nghỉ việc
          </Button>
        }
      >
        Đến ngày nghỉ, hệ thống tự khóa tài khoản và báo IT thu hồi thiết bị. Trưởng phòng duyệt
        trước.
      </PageTitle>
      {!data ? (
        <Loading error={error} reload={reload} />
      ) : (
        <>
          {!!error && <Notice>Không cập nhật được danh sách, đang hiện dữ liệu cũ.</Notice>}
          {data.length ? (
            <Table head={["Mã", "Nhân viên", "Phòng ban", "Nghỉ từ", "Tiến độ", "Trạng thái"]}>
              {data.map((w) => {
                const href = `/offboarding/view?id=${w.id}`;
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
                        {w.data.person}
                      </Link>
                      <span className="block text-xs text-secondary">{w.data.email}</span>
                    </td>
                    <td>{w.department}</td>
                    <td className="whitespace-nowrap">
                      {day(w.data.leave_date)}
                      {isOverdue(w) && (
                        <span className="block text-xs text-danger">Đã đến ngày, chưa duyệt</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap">
                      {w.steps_finished}/{w.step_count} bước
                    </td>
                    <td>
                      <Badge tone={tone} dot>
                        {label}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </Table>
          ) : (
            <Empty title="Chưa có ai báo nghỉ việc">
              Khi có người nghỉ, báo ở đây để tài khoản và quyền được thu hồi đúng ngày.
            </Empty>
          )}
        </>
      )}
      {adding && (
        <AddDialog
          onClose={() => setAdding(false)}
          onDone={(id) => router.push(`/offboarding/view?id=${id}`)}
        />
      )}
    </Page>
  );
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const people = useApi<
    { id: number; full_name: string; department: string; equipment: string[] }[]
  >("/api/offboarding/people");
  const [chosen, setChosen] = useState("");
  const { busy, error, run } = useAction();
  const person = people.data?.find((p) => String(p.id) === chosen);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = { user_id: Number(chosen), ...readLeaving(new FormData(event.currentTarget)) };
    await run(async () => {
      onDone((await api<{ id: number }>("/api/offboarding", { method: "POST", body })).id);
    });
  }

  return (
    <Dialog title="Báo nghỉ việc" onClose={onClose}>
      {!people.data ? (
        <Loading error={people.error} reload={people.reload} />
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <SelectField
            label="Nhân viên"
            value={chosen}
            onChange={(e) => setChosen(e.target.value)}
            required
          >
            <option value="" disabled>
              Chọn nhân viên
            </option>
            {people.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}, {p.department}
              </option>
            ))}
          </SelectField>
          {/* Another person has other equipment, so the fields start again. */}
          <LeavingFields key={chosen} value={{ equipment: person?.equipment }} />
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button onClick={onClose}>Hủy</Button>
            <Button type="submit" variant="primary" busy={busy}>
              Gửi trưởng phòng duyệt
            </Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}
