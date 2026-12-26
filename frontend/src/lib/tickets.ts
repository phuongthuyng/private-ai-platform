import type { Tone } from "@/components/ui";
import { number } from "./format";
import type { Category, Priority, Ticket } from "./types";

export const CATEGORIES: Record<Category, string> = {
  access: "Quyền truy cập",
  account: "Tài khoản",
  network: "Mạng, VPN",
  hardware: "Thiết bị",
  software: "Phần mềm",
  printer: "Máy in",
  other: "Khác",
};

export const PRIORITIES: Record<Priority, string> = {
  high: "Cao",
  medium: "Trung bình",
  low: "Thấp",
};

export const TICKET_STATUS: Record<Ticket["status"], { label: string; tone: Tone }> = {
  new: { label: "Mới", tone: "info" },
  in_progress: { label: "Đang xử lý", tone: "warning" },
  done: { label: "Đã xong", tone: "success" },
};

export const ticketCode = (id: number) => `IT-${String(id).padStart(4, "0")}`;

const HOUR = 3_600_000;

/** Late, or late within the hour. */
export const isUrgent = (t: Ticket, now = Date.now()) =>
  t.status !== "done" && new Date(t.due_at).getTime() - now < HOUR;

export function timeLeft(t: Ticket, now = Date.now()): { text: string; tone: Tone } {
  if (t.status === "done") return { text: "–", tone: "neutral" };
  const left = new Date(t.due_at).getTime() - now;
  const minutes = Math.round(Math.abs(left) / 60_000);
  const size =
    minutes < 60
      ? `${minutes} phút`
      : minutes < 60 * 24
        ? `${number(minutes / 60)} giờ`
        : `${number(minutes / 60 / 24)} ngày`;
  if (left < 0) return { text: `Quá hạn ${size}`, tone: "danger" };
  return { text: `Còn ${size}`, tone: left < HOUR ? "warning" : "neutral" };
}
