"use client";

import type { FormEvent } from "react";
import { api, useAction } from "@/lib/api";
import { ApiError } from "@/lib/errors";
import { Button, Field, Notice } from "./ui";

export function PasswordForm({ onDone }: { onDone: () => void }) {
  const { busy, error, run } = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const changed = await run(async () => {
      if (form.get("new") !== form.get("repeat")) throw new ApiError(0, "passwords_differ");
      await api("/api/me/password", {
        method: "POST",
        body: { current_password: form.get("current"), new_password: form.get("new") },
      });
    });
    if (changed) onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field
        label="Mật khẩu hiện tại"
        name="current"
        type="password"
        autoComplete="current-password"
        required
      />
      <Field
        label="Mật khẩu mới"
        name="new"
        type="password"
        autoComplete="new-password"
        minLength={12}
        maxLength={128}
        hint="Ít nhất 12 ký tự. Các thiết bị khác sẽ bị đăng xuất."
        required
      />
      <Field
        label="Nhập lại mật khẩu mới"
        name="repeat"
        type="password"
        autoComplete="new-password"
        required
      />
      {error && <Notice>{error}</Notice>}
      <Button type="submit" variant="primary" busy={busy} className="w-full">
        Đổi mật khẩu
      </Button>
    </form>
  );
}
