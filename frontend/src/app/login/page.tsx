"use client";

import { FileText, ShieldCheck, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { Logo } from "@/components/logo";
import { Button, Field, Notice } from "@/components/ui";
import { api, useAction } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const { busy, error, run } = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { email, password } = Object.fromEntries(new FormData(event.currentTarget));
    const signedIn = await run(() =>
      api("/api/auth/login", { method: "POST", body: { email, password } }),
    );
    if (signedIn) router.replace("/");
  }

  return (
    <main className="flex min-h-dvh bg-surface p-2.5">
      <div className="login-panel hidden w-[45%] flex-col justify-between rounded-xl p-16 text-white lg:flex">
        <Logo dark />
        <div className="space-y-8">
          <p className="font-display text-5xl leading-14 font-semibold tracking-tight text-balance">
            Hỏi tài liệu công ty, nhận câu trả lời có nguồn
          </p>
          <p className="text-base text-white/80">
            Trợ lý AI chạy trên máy chủ nội bộ, trả lời theo đúng quyền xem của từng người.
          </p>
          <div aria-hidden className="space-y-4 rounded-xl bg-surface p-5 text-primary">
            <p className="ml-auto w-fit rounded-lg bg-canvas px-4 py-2">
              Nghỉ 3 ngày liên tục thì ai duyệt?
            </p>
            <div className="flex gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-md bg-brand-deep text-[#c0ec3f]">
                <Sparkles size={14} />
              </span>
              <div className="space-y-2">
                <p>Trưởng phòng duyệt trên hệ thống, trước ngày nghỉ ít nhất 5 ngày làm việc.</p>
                <p className="flex w-fit items-center gap-1.5 rounded-md border bg-subtle px-2 py-1 text-xs font-medium">
                  <FileText size={13} /> Nội quy lao động 2026.pdf
                </p>
              </div>
            </div>
          </div>
        </div>
        <p className="text-xs text-white/70">Phòng Công nghệ thông tin · Private AI</p>
      </div>

      <div className="grid flex-1 place-items-center p-4">
        <form onSubmit={submit} className="w-full max-w-100 space-y-5">
          <div className="pb-4 lg:hidden">
            <Logo />
          </div>
          <div>
            <h1 className="text-[32px] leading-10">Đăng nhập</h1>
            <p className="mt-1 text-secondary">Dùng tài khoản công ty để tiếp tục.</p>
          </div>
          <Field
            label="Email công ty"
            name="email"
            type="email"
            autoComplete="username"
            maxLength={254}
            required
            autoFocus
          />
          <Field
            label="Mật khẩu"
            name="password"
            type="password"
            autoComplete="current-password"
            maxLength={128}
            required
          />
          {error && <Notice>{error}</Notice>}
          <Button type="submit" variant="primary" busy={busy} className="w-full">
            Đăng nhập
          </Button>
          <p className="flex gap-2.5 rounded-md bg-subtle p-3 text-xs text-secondary">
            <ShieldCheck size={16} aria-hidden className="mt-0.5 shrink-0 text-brand" />
            Hệ thống nội bộ, mọi lượt truy cập được ghi nhật ký. Quên mật khẩu hoặc cần hỗ trợ, hãy
            liên hệ phòng IT.
          </p>
        </form>
      </div>
    </main>
  );
}
