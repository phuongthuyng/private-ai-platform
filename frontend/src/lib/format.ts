import type { Confidentiality, Role } from "./types";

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

const NUMBER = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });
const DATE_TIME = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });
const RELATIVE = new Intl.RelativeTimeFormat("vi", { numeric: "auto" });

export const number = (value: number) => NUMBER.format(value);
export const dateTime = (iso: string) => DATE_TIME.format(new Date(iso));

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
