"use client";

import { PanelLeft, Search } from "lucide-react";
import type { ReactNode } from "react";
import { useApp } from "./app-context";
import { IconButton } from "./ui";

/** Header and body of every signed-in page. */
export function Page({
  title,
  plain,
  children,
}: {
  title: string;
  /** Leaves layout and scrolling to the page itself. */
  plain?: boolean;
  children: ReactNode;
}) {
  const { openMenu, openSearch } = useApp();
  return (
    <>
      <header
        className={`flex h-16 shrink-0 items-center gap-2 px-3 sm:px-8 ${title ? "border-b" : ""}`}
      >
        <IconButton icon={PanelLeft} label="Mở menu" onClick={openMenu} className="lg:hidden" />
        <p className="min-w-0 flex-1 truncate text-base font-semibold">{title}</p>
        <button
          type="button"
          onClick={openSearch}
          className="flex h-9 items-center gap-2 rounded-full bg-canvas px-3 text-tertiary hover:bg-subtle"
        >
          <Search size={16} aria-hidden />
          <span className="hidden md:inline">Tìm hội thoại, tài liệu…</span>
          <span className="sr-only md:hidden">Tìm kiếm</span>
          <kbd className="ml-4 hidden rounded-sm border bg-surface px-1.5 font-mono text-xs md:inline">
            Ctrl K
          </kbd>
        </button>
      </header>
      {plain ? (
        children
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="space-y-6 p-4 sm:p-8">{children}</div>
        </div>
      )}
    </>
  );
}

export function PageTitle({
  title,
  children,
  actions,
}: {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl leading-8">{title}</h1>
        {children && <p className="mt-1 text-secondary">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
