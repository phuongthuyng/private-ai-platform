import type { Tone } from "@/components/ui";
import { dateTime, day } from "./format";
import { ticketCode } from "./tickets";
import type { Leaving, Workflow, WorkflowDetail, WorkflowStep } from "./types";

export const workflowCode = (id: number) => `WF-${String(id).padStart(4, "0")}`;

export const WORKFLOW_STATUS: Record<Workflow["status"], { label: string; tone: Tone }> = {
  draft: { label: "Chưa gửi duyệt", tone: "neutral" },
  waiting: { label: "Chờ duyệt", tone: "warning" },
  rejected: { label: "Bị từ chối", tone: "danger" },
  scheduled: { label: "Chờ đến ngày", tone: "info" },
  running: { label: "Đang chạy", tone: "info" },
  failed: { label: "Bị lỗi", tone: "danger" },
  done: { label: "Đã xong", tone: "success" },
  stopped: { label: "Đã dừng", tone: "neutral" },
};

export const isPlanning = (w: Workflow) =>
  w.status === "draft" && (w.job_status === "queued" || w.job_status === "processing");

/** Something the worker is busy with, so the page should look again soon. */
export const isMoving = (w: Workflow) =>
  isPlanning(w) ||
  (w.status === "running" && (w.job_status === "queued" || w.job_status === "processing"));

/** Today by the clock of the person looking, in the form of a date field. */
export const todayValue = () => new Date().toLocaleDateString("sv-SE");

/** The day has come, but nobody has approved: the account still works. */
export const isOverdue = (w: Pick<Workflow, "status"> & { data: Leaving }) =>
  (w.status === "waiting" || w.status === "rejected") && w.data.leave_date <= todayValue();

export function workflowTitle(w: Workflow): string {
  if (w.kind === "onboarding") return `Nhận việc: ${w.data.full_name}`;
  if (w.kind === "offboarding") return `Nghỉ việc: ${w.data.person}`;
  return `Cấp quyền đọc tài liệu ${w.data.department}`;
}

export function workflowNote(w: Workflow): string {
  if (w.kind === "onboarding") return `${w.data.position} · bắt đầu ${day(w.data.start_date)}`;
  if (w.kind === "offboarding") return `${w.department} · nghỉ từ ${day(w.data.leave_date)}`;
  return `Cho ${w.data.person}${w.ticket_id ? ` · từ ${ticketCode(w.ticket_id)}` : ""}`;
}

/** Short name, for the list of steps. */
export function stepTitle(step: WorkflowStep): string {
  switch (step.action) {
    case "create_account":
      return "Tạo tài khoản";
    case "request_documents":
      return `Xin quyền đọc tài liệu ${step.args.department}`;
    case "create_ticket":
      return step.args.equipment.length ? "Chuẩn bị thiết bị" : "Bàn giao tài khoản";
    case "draft_welcome":
      return "Soạn thư chào mừng";
    case "grant_documents":
      return `Cấp quyền đọc tài liệu ${step.args.department}`;
    case "answer_ticket":
      return `Trả lời yêu cầu ${ticketCode(step.args.ticket_id)}`;
    case "lock_account":
      return "Khóa tài khoản";
    case "revoke_access":
      return "Gỡ quyền cấp riêng";
    case "return_equipment":
      return "Gửi yêu cầu thu hồi cho IT";
    case "hand_over":
      return "Chuyển việc đang chờ";
    case "confirm_return":
      return "IT xác nhận đã thu hồi";
  }
}

/** What exactly happens on approval. */
export function stepEffect(step: WorkflowStep): string {
  switch (step.action) {
    case "create_account":
      return `Tạo tài khoản ${step.args.email}, vai trò Nhân viên`;
    case "request_documents":
      return `Gửi yêu cầu đọc tài liệu ${step.args.department} (${step.args.days} ngày) để trưởng phòng đó duyệt`;
    case "create_ticket":
      return step.args.equipment.length
        ? `Gửi yêu cầu cho IT: chuẩn bị ${step.args.equipment.join(", ")} và bàn giao tài khoản`
        : "Gửi yêu cầu cho IT: bàn giao tài khoản";
    case "draft_welcome":
      return "Nhờ AI soạn thư chào mừng, phòng Nhân sự đọc lại rồi gửi";
    case "grant_documents":
      return `Cho ${step.args.person} đọc tài liệu ${step.args.department} trong ${step.args.days} ngày`;
    case "answer_ticket":
      return `Trả lời người gửi và đóng yêu cầu ${ticketCode(step.args.ticket_id)}`;
    case "lock_account":
      return `Khóa tài khoản ${step.args.email} và đăng xuất khỏi mọi thiết bị`;
    case "revoke_access":
      return "Gỡ quyền đọc tài liệu cấp riêng, hủy yêu cầu xin quyền còn mở";
    case "return_equipment":
      return `Gửi yêu cầu cho IT: thu hồi ${step.args.equipment.join(", ") || "thiết bị"}, khóa email và VPN`;
    case "hand_over":
      return "Chuyển yêu cầu chờ duyệt cho người duyệt khác, trả yêu cầu hỗ trợ về hàng đợi";
    case "confirm_return":
      return "Chỉ kết thúc khi IT đóng yêu cầu thu hồi";
  }
}

/** What a finished step left behind. */
export function stepResult(step: WorkflowStep): string {
  const { result } = step;
  if (step.status !== "done") return stepEffect(step);
  switch (step.action) {
    case "create_account":
      return `${result.email}. IT cấp mật khẩu tạm khi bàn giao.`;
    case "request_documents":
      return `Đã gửi ${workflowCode(result.workflow_id!)} · ${
        step.request_status ? WORKFLOW_STATUS[step.request_status].label.toLowerCase() : ""
      }`;
    case "create_ticket":
    case "answer_ticket":
    case "return_equipment":
      return `Yêu cầu ${ticketCode(result.ticket_id!)}`;
    case "draft_welcome":
      return "Đã có bản nháp";
    case "grant_documents":
      return `Đến ${dateTime(result.expires_at!)}`;
    case "lock_account":
      return `${step.args.email} đã khóa và đăng xuất khỏi mọi thiết bị`;
    case "revoke_access":
      return result.departments?.length
        ? `Đã gỡ tài liệu ${result.departments.join(", ")}`
        : "Không có quyền nào cấp riêng";
    case "hand_over": {
      const moved = [
        result.approvers?.length && `Yêu cầu chờ duyệt chuyển cho ${result.approvers.join(", ")}`,
        result.tickets && `${result.tickets} yêu cầu hỗ trợ về hàng đợi`,
      ].filter(Boolean);
      return moved.join(". ") || "Không có việc nào đang chờ người này";
    }
    case "confirm_return":
      return `IT đã đóng ${ticketCode(result.ticket_id!)}`;
  }
}

/** The step the worker is on. */
export const currentStep = (w: WorkflowDetail) =>
  w.status === "running" ? w.steps.find((s) => s.status === "pending") : undefined;

export const readLines = (text: string) => [
  ...new Set(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  ),
];
