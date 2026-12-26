import type { Tone } from "@/components/ui";
import type { Invoice, InvoiceValues } from "./types";

export const STATES: Record<Invoice["state"], { label: string; tone: Tone }> = {
  reading: { label: "Đang đọc", tone: "info" },
  failed: { label: "Lỗi đọc file", tone: "danger" },
  missing: { label: "Thiếu thông tin", tone: "warning" },
  review: { label: "Chờ duyệt", tone: "warning" },
  approved: { label: "Đã duyệt", tone: "success" },
  returned: { label: "Trả lại", tone: "neutral" },
};

export const FIELD_NAMES: Record<keyof InvoiceValues, string> = {
  supplier: "Nhà cung cấp",
  tax_code: "Mã số thuế",
  number: "Số hóa đơn",
  invoice_date: "Ngày hóa đơn",
  subtotal: "Tiền hàng",
  vat: "Tiền thuế GTGT",
  total: "Tổng tiền",
  purchase_order: "Mã đơn mua hàng",
};

/** What is wrong with an invoice, in words. The API decides which ones block approval. */
export function problemText(code: string, invoice: Invoice): string {
  if (code.startsWith("missing_")) {
    return `Thiếu ${FIELD_NAMES[code.slice(8) as keyof InvoiceValues].toLowerCase()}`;
  }
  if (code === "amounts_differ") return "Tiền hàng cộng thuế không bằng tổng tiền";
  if (code === "tax_code_invalid") return "Mã số thuế sai số kiểm tra, có thể đọc nhầm chữ số";
  return `Trùng nhà cung cấp và số hóa đơn với hóa đơn số ${invoice.duplicate_of} trong hệ thống`;
}

export const isWarningOnly = (code: string) => code === "tax_code_invalid";
