import type { Tone } from "@/components/ui";
import type { Incident } from "./types";

export const INCIDENT_STATUS: Record<Incident["status"], { label: string; tone: Tone }> = {
  open: { label: "Đang xảy ra", tone: "danger" },
  resolved: { label: "Đã hết, chờ kết luận", tone: "warning" },
  closed: { label: "Đã đóng", tone: "success" },
};

export const SEVERITY: Record<Incident["severity"], { label: string; tone: Tone }> = {
  critical: { label: "Nghiêm trọng", tone: "danger" },
  warning: { label: "Cảnh báo", tone: "warning" },
};

export const LOG_TONE: Record<string, Tone> = {
  WARNING: "warning",
  ERROR: "danger",
  CRITICAL: "danger",
};

/** What each service does, for people who do not know its name. */
export const SERVICE_ROLES: Record<string, string> = {
  backend: "Ứng dụng và Gateway",
  worker: "Việc chạy nền",
  postgres: "Cơ sở dữ liệu",
  ollama: "Máy chủ model",
  prometheus: "Thu thập số liệu",
  alertmanager: "Gửi cảnh báo",
  loki: "Lưu nhật ký",
  alloy: "Thu nhật ký và số liệu máy chủ",
  grafana: "Biểu đồ",
  n8n: "Nhắc việc và thông báo",
};

export const incidentCode = (id: number) => `INC-${String(id).padStart(4, "0")}`;

/** From `start` to `end`, or until now: "2 giờ 5 phút". */
export function duration(start: string, end?: string | null, now = Date.now()): string {
  const minutes = Math.floor(
    ((end ? new Date(end).getTime() : now) - new Date(start).getTime()) / 60_000,
  );
  if (minutes < 1) return "dưới 1 phút";
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60)];
  if (days) return hours ? `${days} ngày ${hours} giờ` : `${days} ngày`;
  if (hours) return minutes % 60 ? `${hours} giờ ${minutes % 60} phút` : `${hours} giờ`;
  return `${minutes} phút`;
}
