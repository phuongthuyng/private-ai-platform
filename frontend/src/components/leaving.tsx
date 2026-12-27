import type { ReactNode } from "react";
import { ROLES } from "@/lib/format";
import type { Leaving, WorkflowDetail } from "@/lib/types";
import { readLines, todayValue } from "@/lib/workflows";
import { Field, TextField } from "./ui";

/** What HR enters about someone who leaves. Read back with FormData. */
export function LeavingFields({ value }: { value?: Partial<Leaving> }) {
  return (
    <>
      <Field
        name="leave_date"
        type="date"
        label="Ngày nghỉ việc"
        hint="Khóa từ 0 giờ ngày này, nên chọn ngày sau buổi làm cuối cùng."
        min={todayValue()}
        defaultValue={value?.leave_date}
        required
      />
      <TextField
        name="reason"
        label="Lý do"
        hint="Chỉ phòng Nhân sự và người duyệt đọc được."
        defaultValue={value?.reason}
        maxLength={500}
        rows={2}
        required
      />
      <TextField
        name="equipment"
        label="Thiết bị cần thu hồi, mỗi dòng một món"
        defaultValue={value?.equipment?.join("\n")}
        rows={2}
      />
    </>
  );
}

export function readLeaving(form: FormData): Pick<Leaving, "leave_date" | "reason" | "equipment"> {
  return {
    leave_date: String(form.get("leave_date")),
    reason: String(form.get("reason")),
    equipment: readLines(String(form.get("equipment"))),
  };
}

export function leaverFacts(leaver: WorkflowDetail["leaver"]): [string, ReactNode][] {
  if (!leaver) return [];
  return [
    ["Vai trò", ROLES[leaver.role]],
    ["Yêu cầu đang chờ người này duyệt", leaver.approvals],
    ["Yêu cầu hỗ trợ đang phụ trách", leaver.tickets],
    ["Quyền đọc tài liệu cấp riêng", leaver.documents.join(", ") || "Không có"],
  ];
}
