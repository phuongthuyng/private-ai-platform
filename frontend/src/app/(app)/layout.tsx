import { type ReactNode, Suspense } from "react";
import { AppShell } from "@/components/app-shell";

export default function AppLayout({ children }: { children: ReactNode }) {
  // The address is only known in the browser, because pages are built ahead of time.
  return (
    <Suspense>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
