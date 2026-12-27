import type { App, Confidentiality, Purpose, Role } from "./types";

export const ROLES: Record<Role, string> = {
  admin: "Quản trị viên",
  dept_manager: "Trưởng phòng",
  user: "Nhân viên",
};

export const CONFIDENTIALITY: Record<Confidentiality, string> = {
  public: "Công khai",
  internal: "Nội bộ",
  confidential: "Mật",
  secret: "Tối mật",
};

export const PURPOSES: Record<Purpose, string> = {
  chat: "Hỏi tự do",
  documents: "Hỏi đáp tài liệu",
  helpdesk: "Phân loại yêu cầu IT",
  invoices: "Đọc hóa đơn",
  sheets: "Phân tích bảng tính",
  automation: "Quy trình nhân viên mới",
  incidents: "Tóm tắt sự cố",
};

export const APPS: Record<App, string> = {
  hr: "Trợ lý nhân sự (tài liệu của phòng này)",
  helpdesk: "Xử lý yêu cầu hỗ trợ IT",
  invoices: "Trích xuất hóa đơn",
  sheets: "Phân tích bảng tính",
  onboarding: "Quy trình nhận việc, nghỉ việc",
};

const NUMBER = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });
const MONEY = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const DATE_TIME = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });
const CLOCK = new Intl.DateTimeFormat("vi-VN", { timeStyle: "medium" });
const RELATIVE = new Intl.RelativeTimeFormat("vi", { numeric: "auto" });

export const number = (value: number) => NUMBER.format(value);
export const money = (value: number) => MONEY.format(value);
export const dateTime = (iso: string) => DATE_TIME.format(new Date(iso));
/** With seconds, for logs. */
export const clock = (iso: string) => CLOCK.format(new Date(iso));

/** "2026-12-18" as 18/12/2026, without going through a time zone. */
export const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
/** "2026-12" as 12/2026. */
export const month = (value: string) => value.split("-").reverse().map(Number).join("/");

/** Reads what money() shows: 1.250.000 or 1.250.000,50. NaN when it is not an amount. */
export function parseMoney(text: string): number {
  const plain = text.replace(/[\s.đ₫]/g, "").replace(",", ".");
  return /^\d+(\.\d{1,2})?$/.test(plain) ? Number(plain) : NaN;
}

export function bytes(value: number): string {
  if (value >= 1e9) return `${number(value / 1e9)} GB`;
  if (value >= 1e6) return `${number(value / 1e6)} MB`;
  return `${number(Math.max(1, Math.round(value / 1e3)))} KB`;
}

export function tokens(value: number): string {
  if (value >= 1e6) return `${number(value / 1e6)} triệu`;
  if (value >= 1e3) return `${number(value / 1e3)} nghìn`;
  return number(value);
}

export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  if (minutes > -1) return "vừa xong";
  if (minutes > -60) return RELATIVE.format(minutes, "minute");
  if (minutes > -60 * 24) return RELATIVE.format(Math.round(minutes / 60), "hour");
  if (minutes > -60 * 24 * 30) return RELATIVE.format(Math.round(minutes / 60 / 24), "day");
  return dateTime(iso);
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words.at(-1)![0] : "")).toUpperCase();
}

/** Ignores case and Vietnamese accents, so "nghi phep" finds "Nghỉ phép". */
export function matches(text: string, query: string): boolean {
  const plain = (s: string) =>
    s
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/đ/gi, "d")
      .toLowerCase();
  return plain(text).includes(plain(query.trim()));
}

export function browserName(userAgent: string): string {
  const system =
    /Windows|Android|iPhone|iPad|Mac OS X|Linux/.exec(userAgent)?.[0].replace("Mac OS X", "macOS") ??
    "Thiết bị khác";
  const browser = /Edg|Firefox|Chrome|Safari/.exec(userAgent)?.[0].replace("Edg", "Edge");
  return browser ? `${browser} trên ${system}` : system;
}
