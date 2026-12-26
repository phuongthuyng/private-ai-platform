import type { Tone } from "@/components/ui";
import type { Doc, Me } from "./types";

export const STATUS: Record<Doc["status"], { label: string; tone: Tone }> = {
  queued: { label: "Đang chờ", tone: "warning" },
  processing: { label: "Đang xử lý", tone: "warning" },
  indexed: { label: "Sẵn sàng", tone: "success" },
  failed: { label: "Lỗi đọc file", tone: "danger" },
};

export const isPending = (d: Doc) => d.status === "queued" || d.status === "processing";

export const canUpload = (me: Me) => me.role !== "user";

/** The API applies the same rule; this only hides buttons that would be refused. */
export const canManage = (me: Me, d: Pick<Doc, "department_id">) =>
  me.role === "admin" || (me.role === "dept_manager" && me.department_id === d.department_id);
