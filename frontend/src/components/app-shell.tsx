"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useApi } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import type { Conversation, Me } from "@/lib/types";
import { AppContext } from "./app-context";
import { Logo } from "./logo";
import { PasswordForm } from "./password-form";
import { SearchDialog } from "./search";
import { Sidebar } from "./sidebar";
import { Loading } from "./ui";

/** How often an open page checks that its session is still valid. */
const SESSION_CHECK_MS = 5 * 60_000;

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const me = useApi<Me>("/api/me", SESSION_CHECK_MS);
  const ready = me.data && !me.data.must_change_password;
  const conversations = useApi<Conversation[]>(ready ? "/api/conversations" : null);
  const [searching, setSearching] = useState(false);

  // The drawer belongs to the address it was opened on, so following a link closes it.
  const address = `${usePathname()}?${useSearchParams()}`;
  const [menuAt, setMenuAt] = useState<string | null>(null);
  const menuOpen = menuAt === address;

  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (signedOut) router.replace("/login");
  }, [signedOut, router]);

  useEffect(() => {
    if (!ready) return;
    const open = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
      }
      if (e.key === "Escape") setMenuAt(null);
    };
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, [ready]);

  const openMenu = useCallback(() => setMenuAt(address), [address]);
  const openSearch = useCallback(() => setSearching(true), []);

  if (!me.data || signedOut) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <Loading error={signedOut ? undefined : me.error} reload={me.reload} />
      </main>
    );
  }
  if (me.data.must_change_password) {
    return (
      <main className="grid min-h-dvh place-items-center p-4">
        <div className="w-full max-w-md space-y-6 rounded-xl border bg-surface p-8">
          <Logo />
          <div>
            <h1 className="text-2xl leading-8">Đặt mật khẩu của bạn</h1>
            <p className="mt-1 text-secondary">
              Mật khẩu tạm do IT cấp chỉ dùng cho lần đăng nhập đầu tiên.
            </p>
          </div>
          <PasswordForm onDone={me.reload} />
        </div>
      </main>
    );
  }
  return (
    <AppContext
      value={{
        me: me.data,
        reloadMe: me.reload,
        conversations: conversations.data ?? [],
        reloadConversations: conversations.reload,
        openMenu,
        openSearch,
      }}
    >
      <div className="flex h-dvh">
        {menuOpen && (
          <div
            aria-hidden
            onClick={() => setMenuAt(null)}
            className="fixed inset-0 z-10 bg-brand-deep/45 lg:hidden"
          />
        )}
        <div
          className={`z-20 shrink-0 bg-canvas max-lg:fixed max-lg:inset-y-0 max-lg:left-0 ${
            menuOpen ? "shadow-xl" : "max-lg:hidden"
          }`}
        >
          <Sidebar />
        </div>
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden border bg-surface lg:my-2.5 lg:mr-2.5 lg:rounded-xl">
          {children}
        </main>
      </div>
      {searching && <SearchDialog onClose={() => setSearching(false)} />}
    </AppContext>
  );
}
