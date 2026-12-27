import { fileError } from "./errors";
import { APPS, CONFIDENTIALITY, day, ROLES } from "./format";
import { CATEGORIES, PRIORITIES, TICKET_STATUS } from "./tickets";
import type { AuditEntry } from "./types";

const ACTIONS: Record<string, string> = {
  "access.grant": "Cấp quyền đọc tài liệu",
  "access.revoke": "Gỡ quyền đọc tài liệu",
  access: "Mở chức năng ngoài quyền",
  "auth.login": "Đăng nhập",
  "auth.login_blocked": "Đăng nhập bị tạm khóa",
  "auth.logout": "Đăng xuất",
  "auth.password_change": "Đổi mật khẩu",
  "auth.session_revoke": "Đăng xuất một thiết bị",
  "department.apps": "Đổi ứng dụng của phòng",
  "department.create": "Thêm phòng ban",
  "department.readable": "Đổi quyền xem tài liệu của phòng",
  "department.update": "Sửa phòng ban",
  "document.delete": "Xóa tài liệu",
  "document.download": "Tải file gốc",
  "document.read": "Mở tài liệu",
  "document.update": "Đổi quyền xem tài liệu",
  "document.upload": "Tải tài liệu lên",
  "documents.ask": "Hỏi trên tài liệu",
  "incident.close": "Đóng sự cố",
  "invoice.approve": "Duyệt hóa đơn",
  "invoice.delete": "Xóa hóa đơn",
  "invoice.download": "Tải file hóa đơn",
  "invoice.export": "Xuất hóa đơn ra Excel",
  "invoice.return": "Trả lại hóa đơn",
  "invoice.update": "Sửa hóa đơn",
  "invoice.upload": "Tải hóa đơn lên",
  "model.route": "Đổi model",
  "sheet.delete": "Xóa bảng tính",
  "sheet.export": "Xuất báo cáo ra Excel",
  "sheet.upload": "Tải bảng tính lên",
  "source.create": "Thêm nguồn tài liệu",
  "source.delete": "Gỡ nguồn tài liệu",
  "source.sync": "Đồng bộ nguồn tài liệu",
  "ticket.create": "Gửi yêu cầu hỗ trợ",
  "ticket.update": "Cập nhật yêu cầu hỗ trợ",
  "user.create": "Thêm người dùng",
  "user.reset_password": "Cấp lại mật khẩu",
  "user.update": "Sửa người dùng",
  "workflow.approve": "Duyệt yêu cầu",
  "workflow.change": "Đổi yêu cầu, gửi duyệt lại",
  "workflow.create": "Tạo quy trình",
  "workflow.reject": "Từ chối yêu cầu",
  "workflow.retry": "Chạy lại bước lỗi",
  "workflow.skip": "Bỏ qua một bước",
  "workflow.step": "Chạy xong một bước",
  "workflow.step_failed": "Một bước bị lỗi",
  "workflow.stop": "Dừng quy trình",
  "workflow.submit": "Gửi duyệt",
};

const FIELDS: Record<string, string> = {
  assignee_id: "người phụ trách số",
  category: "loại",
  company_wide: "toàn công ty",
  confidentiality: "mức bảo mật",
  daily_requests_per_user: "câu hỏi mỗi ngày",
  department_id: "phòng ban số",
  full_name: "họ tên",
  is_active: "đang hoạt động",
  leave_date: "ngày nghỉ việc",
  monthly_token_quota: "token mỗi tháng",
  name: "tên",
  priority: "ưu tiên",
  role: "vai trò",
  status: "trạng thái",
};

/** Elsewhere an empty value means that there is no limit. */
const UNSET = new Set(["assignee_id", "category", "priority"]);

const STEPS: Record<string, string> = {
  answer_ticket: "trả lời yêu cầu IT",
  confirm_return: "IT xác nhận đã thu hồi",
  create_account: "tạo tài khoản",
  create_ticket: "gửi yêu cầu cho IT",
  draft_welcome: "soạn thư chào mừng",
  grant_documents: "cấp quyền đọc tài liệu",
  hand_over: "chuyển việc đang chờ",
  lock_account: "khóa tài khoản",
  request_documents: "xin quyền đọc tài liệu",
  return_equipment: "gửi yêu cầu thu hồi cho IT",
  revoke_access: "gỡ quyền cấp riêng",
};

const REASONS: Record<string, string> = {
  disabled: "Tài khoản đã khóa",
  unknown_user: "Không có tài khoản này",
  wrong_password: "Sai mật khẩu",
};

/** `action` is a prefix, `outcome` is exact. */
export const AUDIT_FILTERS = [
  { label: "Tất cả", query: "" },
  { label: "Bị chặn", query: "outcome=denied" },
  { label: "Đăng nhập", query: "action=auth." },
  { label: "Hỏi tài liệu", query: "action=documents." },
  { label: "Tài liệu", query: "action=document." },
  { label: "Yêu cầu hỗ trợ", query: "action=ticket." },
  { label: "Hóa đơn", query: "action=invoice." },
  { label: "Bảng tính", query: "action=sheet." },
  { label: "Phê duyệt, quy trình", query: "action=workflow." },
  { label: "Quyền đọc tài liệu", query: "action=access." },
  { label: "Người dùng", query: "action=user." },
  { label: "Phòng ban", query: "action=department." },
  { label: "Nguồn", query: "action=source." },
  { label: "Model", query: "action=model." },
  { label: "Sự cố", query: "action=incident." },
];

export const actionName = (action: string) => ACTIONS[action] ?? action;

export function describe({ action, target, detail }: AuditEntry): string {
  if (action === "documents.ask") {
    const found = Array.isArray(detail.documents) ? detail.documents.length : 0;
    const blocked = Number(detail.blocked_chunks ?? 0);
    if (blocked) return `${blocked} đoạn bị loại theo quyền`;
    return found ? `Tìm thấy ${found} tài liệu liên quan` : "Không có tài liệu phù hợp";
  }
  if (action === "department.apps") {
    const names = (apps: unknown) =>
      Array.isArray(apps) && apps.length ? apps.map(show).join(", ") : "không có";
    return `${target}: ${names(detail.before)} → ${names(detail.after)}`;
  }
  const parts = [action.startsWith("auth.") ? null : target];
  if (typeof detail.step === "string") parts.push(STEPS[detail.step] ?? detail.step);
  if (action.startsWith("access.")) parts.push(`tài liệu ${detail.department}`);
  if (typeof detail.via === "string" && detail.via.startsWith("WF-")) {
    parts.push(`theo ${detail.via}`);
  }
  if (typeof detail.reason === "string") parts.push(REASONS[detail.reason] ?? detail.reason);
  if (typeof detail.error === "string") parts.push(fileError(detail.error));
  if ("after" in detail) parts.push(change(detail.before, detail.after));
  return parts.filter(Boolean).join(" · ");
}

function change(before: unknown, after: unknown): string {
  if (isRecord(before) && isRecord(after)) {
    const value = (key: string, v: unknown) =>
      v === null && UNSET.has(key) ? "chưa có" : show(v);
    return Object.keys(after)
      .map((key) => `${FIELDS[key] ?? key}: ${value(key, before[key])} → ${value(key, after[key])}`)
      .join("; ");
  }
  return `${show(before)} → ${show(after)}`;
}

const STATUSES = Object.fromEntries(
  Object.entries(TICKET_STATUS).map(([key, { label }]) => [key, label]),
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function show(value: unknown): string {
  if (value === null || value === undefined) return "không giới hạn";
  if (typeof value === "boolean") return value ? "có" : "không";
  if (Array.isArray(value)) return value.length ? `phòng số ${value.join(", ")}` : "không có";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return day(text);
  return { ...ROLES, ...CONFIDENTIALITY, ...APPS, ...CATEGORIES, ...PRIORITIES, ...STATUSES }[text] ?? text;
}
