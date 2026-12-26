"use client";

import type { FormEvent } from "react";
import { api, useAction } from "@/lib/api";
import { Button, Dialog, DialogActions, Field, Notice, TextField } from "./ui";

const TITLE_LENGTH = 120;

export function TicketDialog({
  title = "",
  description = "",
  onClose,
  onDone,
}: {
  title?: string;
  description?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, error, run } = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (await run(() => api("/api/tickets", { method: "POST", body }))) onDone();
  }

  return (
    <Dialog title="Gửi yêu cầu cho IT" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field
          name="title"
          label="Tóm tắt"
          defaultValue={title.slice(0, TITLE_LENGTH)}
          maxLength={TITLE_LENGTH}
          required
        />
        <TextField
          name="description"
          label="Mô tả"
          hint="Lỗi xảy ra khi nào, màn hình báo gì, đã thử cách nào. Đừng ghi mật khẩu."
          defaultValue={description}
          maxLength={4_000}
          required
        />
        <Field name="device" label="Thiết bị (nếu có)" placeholder="Ví dụ: LAP-0231" maxLength={60} />
        {error && <Notice>{error}</Notice>}
        <DialogActions>
          <Button onClick={onClose}>Hủy</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Gửi yêu cầu
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
