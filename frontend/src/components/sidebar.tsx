"use client";

import { ArrowLeft, Check, LogOut, Pencil, PenLine, Settings, Trash2, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { api, useAction, useApi } from "@/lib/api";
import { ROLES } from "@/lib/format";
import { activeHref, adminPages, mainPages, type NavItem } from "@/lib/nav";
import type { Conversation } from "@/lib/types";
import { useApp } from "./app-context";
import { Logo } from "./logo";
import { Avatar, Confirm, IconButton } from "./ui";

const TOP_LINK =
  "flex min-h-10 items-center justify-center gap-2 rounded-md border border-strong bg-surface font-medium hover:bg-canvas";

/** How often the numbers in the menu are updated. */
const COUNTS_CHECK_MS = 60_000;

export function Sidebar() {
  const { me } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const inAdmin = pathname.startsWith("/admin");
  const pages = adminPages(me.role);
  const main = mainPages(me.apps, me.role);
  const { data: open } = useApi<{ queue: number | null }>(
    me.apps.includes("helpdesk") ? "/api/tickets/summary" : null,
    COUNTS_CHECK_MS,
  );
  const { data: approvals } = useApi<{ waiting: number }>(
    me.role === "user" ? null : "/api/workflows/summary",
    COUNTS_CHECK_MS,
  );
  const { data: incidents } = useApi<{ open: number }>(
    inAdmin && me.role === "admin" ? "/api/admin/incidents/summary" : null,
    COUNTS_CHECK_MS,
  );
  const { busy, run } = useAction();

  return (
    <nav aria-label="Menu chính" className="flex h-full w-66 flex-col gap-4 p-3 pt-6">
      <div className="px-1">
        <Logo />
      </div>
      {inAdmin ? (
        <Link href="/" className={TOP_LINK}>
          <ArrowLeft size={16} aria-hidden /> Về trang trò chuyện
        </Link>
      ) : (
        <Link href="/" className={TOP_LINK}>
          <PenLine size={16} aria-hidden /> Cuộc trò chuyện mới
        </Link>
      )}
      <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
        {inAdmin ? (
          <Links
            items={pages}
            badges={{ "/admin/incidents": incidents?.open ?? 0 }}
            pathname={pathname}
          />
        ) : (
          <>
            <Links
              items={
                pages.length
                  ? [...main, { href: pages[0].href, label: "Quản trị", icon: Settings }]
                  : main
              }
              badges={{
                "/support/queue": open?.queue ?? 0,
                "/approvals": approvals?.waiting ?? 0,
              }}
              pathname={pathname}
            />
            <Recent />
          </>
        )}
      </div>
      <div className="flex items-center gap-1">
        <Link
          href="/profile"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-2 hover:bg-subtle"
        >
          <Avatar name={me.full_name} />
          <span className="min-w-0">
            <span className="block truncate leading-5 font-medium">{me.full_name}</span>
            <span className="block truncate text-xs text-secondary">
              {me.role === "user" ? me.department : `${ROLES[me.role]} · ${me.department}`}
            </span>
          </span>
        </Link>
        <IconButton
          icon={LogOut}
          label="Đăng xuất"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api("/api/auth/logout", { method: "POST" });
              router.replace("/login");
            })
          }
        />
      </div>
    </nav>
  );
}

function Links({
  items,
  pathname,
  badges = {},
}: {
  items: NavItem[];
  pathname: string;
  badges?: Record<string, number>;
}) {
  const current = activeHref(items, pathname);
  return (
    <ul className="space-y-0.5">
      {items.map(({ href, label, icon: Icon, group }, i) => {
        const active = href === current;
        return (
          <li key={href}>
            {group && group !== items[i - 1]?.group && (
              <p className="px-3 pt-3 pb-1 text-xs text-tertiary">{group}</p>
            )}
            <Link
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-10 items-center gap-3 rounded-md px-3 ${
                active
                  ? "bg-surface font-medium shadow-sm [&_svg]:text-brand"
                  : "text-secondary hover:bg-subtle"
              }`}
            >
              <Icon size={18} aria-hidden /> {label}
              {badges[href] > 0 && (
                <span className="ml-auto rounded-full bg-accent px-2 text-xs font-semibold text-on-accent">
                  {badges[href]}
                  <span className="sr-only"> cần xử lý</span>
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Recent() {
  const { conversations } = useApp();
  if (!conversations.length) return null;
  return (
    <div>
      <p className="px-1 pb-1 text-[11px] font-semibold tracking-wider text-tertiary uppercase">
        Gần đây
      </p>
      <ul>
        {conversations.map((c) => (
          <RecentItem key={c.id} conversation={c} />
        ))}
      </ul>
    </div>
  );
}

function RecentItem({ conversation: { id, title } }: { conversation: Conversation }) {
  const { reloadConversations } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const active = useSearchParams().get("c") === String(id) && ["/", "/support"].includes(pathname);
  const [mode, setMode] = useState<"rename" | "delete" | null>(null);
  const { busy, error, run } = useAction();

  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("title")).trim();
    if (name && name !== title) {
      const body = { title: name };
      if (!(await run(() => api(`/api/conversations/${id}`, { method: "PATCH", body })))) return;
      reloadConversations();
    }
    setMode(null);
  }

  async function remove() {
    if (!(await run(() => api(`/api/conversations/${id}`, { method: "DELETE" })))) return;
    setMode(null);
    reloadConversations();
    if (active) router.replace("/");
  }

  if (mode === "rename") {
    return (
      <li>
        <form onSubmit={rename} className="flex items-center">
          <input
            autoFocus
            name="title"
            defaultValue={title}
            maxLength={120}
            aria-label="Tên hội thoại"
            onKeyDown={(e) => e.key === "Escape" && setMode(null)}
            className="min-w-0 flex-1 rounded-md border border-strong bg-surface px-2.5 py-1.5"
          />
          <IconButton icon={Check} label="Lưu tên" type="submit" disabled={busy} />
          <IconButton icon={X} label="Hủy" onClick={() => setMode(null)} />
        </form>
        {error && <p className="px-2 text-xs text-danger">{error}</p>}
      </li>
    );
  }
  return (
    <li
      className={`group flex items-center rounded-md ${active ? "bg-surface shadow-sm" : "hover:bg-subtle"}`}
    >
      <Link
        href={`/?c=${id}`}
        aria-current={active ? "page" : undefined}
        className={`min-w-0 flex-1 truncate rounded-md px-3 py-2 ${active ? "" : "text-secondary"}`}
      >
        {title}
      </Link>
      <span className="hidden pr-1 group-focus-within:flex group-hover:flex pointer-coarse:flex">
        <IconButton
          icon={Pencil}
          label={`Đổi tên: ${title}`}
          onClick={() => setMode("rename")}
          className="size-7! [&_svg]:size-3.5"
        />
        <IconButton
          icon={Trash2}
          label={`Xóa: ${title}`}
          onClick={() => setMode("delete")}
          className="size-7! [&_svg]:size-3.5"
        />
      </span>
      {mode === "delete" && (
        <Confirm
          title="Xóa hội thoại?"
          action="Xóa"
          busy={busy}
          error={error}
          onConfirm={() => void remove()}
          onClose={() => setMode(null)}
        >
          “{title}” sẽ bị xóa vĩnh viễn, không khôi phục được.
        </Confirm>
      )}
    </li>
  );
}
