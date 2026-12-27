"use client";

import {
  ArrowRight,
  FileSpreadsheet,
  Inbox,
  LifeBuoy,
  type LucideIcon,
  ReceiptText,
  UserMinus,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import { useApp } from "@/components/app-context";
import { Page, PageTitle } from "@/components/page";
import { Badge } from "@/components/ui";
import type { App } from "@/lib/types";

const CARDS: {
  href: string;
  icon: LucideIcon;
  title: string;
  text: string;
  audience: string;
  app?: App;
}[] = [
  {
    href: "/support",
    icon: LifeBuoy,
    title: "Hỗ trợ IT",
    text: "Tìm cách tự xử lý lỗi theo từng bước, hoặc gửi yêu cầu cho bộ phận IT.",
    audience: "Toàn công ty",
  },
  {
    href: "/support/queue",
    icon: Inbox,
    title: "Yêu cầu hỗ trợ",
    text: "Nhận và trả lời yêu cầu. AI gợi ý phân loại và bản nháp, người xử lý quyết định.",
    audience: "Bộ phận hỗ trợ",
    app: "helpdesk",
  },
  {
    href: "/invoices",
    icon: ReceiptText,
    title: "Trích xuất hóa đơn",
    text: "Đọc hóa đơn PDF hoặc ảnh chụp, đối chiếu số tiền, duyệt rồi xuất ra Excel.",
    audience: "Phòng được cấp quyền",
    app: "invoices",
  },
  {
    href: "/sheets",
    icon: FileSpreadsheet,
    title: "Phân tích bảng tính",
    text: "Biến file Excel, CSV thành báo cáo. Hệ thống tính số, AI viết nhận xét.",
    audience: "Trưởng phòng, phòng được cấp quyền",
    app: "sheets",
  },
  {
    href: "/onboarding",
    icon: UserPlus,
    title: "Nhân viên mới",
    text: "Tạo tài khoản, xin quyền, báo IT chuẩn bị máy. Trưởng phòng duyệt trước khi chạy.",
    audience: "Phòng được cấp quyền",
    app: "onboarding",
  },
  {
    href: "/offboarding",
    icon: UserMinus,
    title: "Nhân viên nghỉ việc",
    text: "Đến ngày thì khóa tài khoản, gỡ quyền, báo IT thu hồi. Trưởng phòng duyệt trước.",
    audience: "Phòng được cấp quyền",
    app: "onboarding",
  },
];

export default function AppsPage() {
  const { me } = useApp();
  return (
    <Page title="Ứng dụng">
      <PageTitle title="Chọn trợ lý cho đúng việc">
        Mỗi ứng dụng chỉ dùng dữ liệu bạn được phép xem.
      </PageTitle>
      <Link
        href="/?a=hr"
        className="login-panel group flex flex-wrap items-end justify-between gap-6 rounded-xl p-6 text-on-brand sm:p-8"
      >
        <span className="max-w-xl space-y-2">
          <span className="block text-xs">
            {me.hr_documents
              ? `${me.hr_documents} tài liệu nhân sự`
              : "Chưa có tài liệu nhân sự bạn được xem"}
          </span>
          <span className="block font-display text-3xl font-semibold tracking-tight">
            Trợ lý nhân sự
          </span>
          <span className="block text-base">
            Hỏi về nghỉ phép, lương, nội quy. Câu trả lời lấy từ tài liệu nhân sự và luôn kèm nguồn.
          </span>
        </span>
        <span className="inline-flex min-h-10 items-center gap-2 rounded-full bg-accent px-5 font-medium text-on-accent">
          Đặt câu hỏi
          <ArrowRight size={16} aria-hidden className="transition-transform group-hover:translate-x-0.5" />
        </span>
      </Link>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {CARDS.filter(({ app }) => !app || me.apps.includes(app)).map(
          ({ href, icon: Icon, title, text, audience }) => (
            <li key={href}>
              <Link
                href={href}
                className="flex h-full flex-col gap-3 rounded-lg border bg-surface p-5 hover:border-brand"
              >
                <span className="grid size-10 place-items-center rounded-md bg-brand-subtle text-brand">
                  <Icon size={20} aria-hidden />
                </span>
                <span className="text-base font-semibold">{title}</span>
                <span className="flex-1 text-secondary">{text}</span>
                <span>
                  <Badge tone="brand">{audience}</Badge>
                </span>
              </Link>
            </li>
          ),
        )}
      </ul>
    </Page>
  );
}
