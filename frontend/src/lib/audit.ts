import { fileError } from "./errors";
import { CONFIDENTIALITY, ROLES } from "./format";
import type { AuditEntry } from "./types";

const ACTIONS: Record<string, string> = {
  access: "Mở chức năng ngoài quyền",
  "auth.login": "Đăng nhập",
  "auth.login_blocked": "Đăng nhập bị tạm khóa",
  "auth.logout": "Đăng xuất",
  "auth.password_change": "Đổi mật khẩu",
  "auth.session_revoke": "Đăng xuất một thiết bị",
  "department.create": "Thêm phòng ban",
  "department.readable": "Đổi quyền xem tài liệu của phòng",
  "department.update": "Sửa phòng ban",
  "document.delete": "Xóa tài liệu",
  "document.download": "Tải file gốc",
  "document.read": "Mở tài liệu",
  "document.update": "Đổi quyền xem tài liệu",
  "document.upload": "Tải tài liệu lên",
  "documents.ask": "Hỏi trên tài liệu",
  "model.route": "Đổi model",
  "source.create": "Thêm nguồn tài liệu",
  "source.delete": "Gỡ nguồn tài liệu",
  "source.sync": "Đồng bộ nguồn tài liệu",
  "user.create": "Thêm người dùng",
  "user.reset_password": "Cấp lại mật khẩu",
  "user.update": "Sửa người dùng",
};

const FIELDS: Record<string, string> = {
  company_wide: "toàn công ty",
  confidentiality: "mức bảo mật",
  daily_requests_per_user: "câu hỏi mỗi ngày",
  department_id: "phòng ban số",
  full_name: "họ tên",
  is_active: "đang hoạt động",
  monthly_token_quota: "token mỗi tháng",
  name: "tên",
  role: "vai trò",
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
  { label: "Người dùng", query: "action=user." },
  { label: "Phòng ban", query: "action=department." },
  { label: "Nguồn", query: "action=source." },
  { label: "Model", query: "action=model." },
];

export const actionName = (action: string) => ACTIONS[action] ?? action;

export function describe({ action, target, detail }: AuditEntry): string {
  if (action === "documents.ask") {
    const found = Array.isArray(detail.documents) ? detail.documents.length : 0;
    const blocked = Number(detail.blocked_chunks ?? 0);
    if (blocked) return `${blocked} đoạn bị loại theo quyền`;
    return found ? `Tìm thấy ${found} tài liệu liên quan` : "Không có tài liệu phù hợp";
  }
  const parts = [action.startsWith("auth.") ? null : target];
  if (typeof detail.reason === "string") parts.push(REASONS[detail.reason] ?? detail.reason);
  if (typeof detail.error === "string") parts.push(fileError(detail.error));
  if ("after" in detail) parts.push(change(detail.before, detail.after));
  return parts.filter(Boolean).join(" · ");
}

function change(before: unknown, after: unknown): string {
  if (isRecord(before) && isRecord(after)) {
    return Object.keys(after)
      .map((key) => `${FIELDS[key] ?? key}: ${show(before[key])} → ${show(after[key])}`)
      .join("; ");
  }
  return `${show(before)} → ${show(after)}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function show(value: unknown): string {
  if (value === null || value === undefined) return "không giới hạn";
  if (typeof value === "boolean") return value ? "có" : "không";
  if (Array.isArray(value)) return value.length ? `phòng số ${value.join(", ")}` : "không có";
  const text = String(value);
  return { ...ROLES, ...CONFIDENTIALITY }[text] ?? text;
}
