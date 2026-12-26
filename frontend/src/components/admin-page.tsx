"use client";

import type { ReactNode } from "react";
import { adminPages } from "@/lib/nav";
import { useApp } from "./app-context";
import { Page } from "./page";
import { Empty } from "./ui";

export function AdminPage({
  href,
  title,
  children,
}: {
  href: string;
  title: string;
  children: ReactNode;
}) {
  const { me } = useApp();
  const allowed = adminPages(me.role).some((item) => item.href === href);
  return (
    <Page title={title}>
      {allowed ? (
        children
      ) : (
        <Empty title="Bạn không có quyền xem trang này">Hãy liên hệ phòng IT nếu cần.</Empty>
      )}
    </Page>
  );
}
