"use client";

import { FileText, History, KeyRound, Monitor } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useApp } from "@/components/app-context";
import { Page } from "@/components/page";
import { PasswordForm } from "@/components/password-form";
import { Avatar, Badge, Button, Dialog, Loading, Notice } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { ago, browserName, dateTime, ROLES } from "@/lib/format";
import type { Session } from "@/lib/types";

export default function ProfilePage() {
  const { me } = useApp();
  const { data, error, reload } = useApi<Session[]>("/api/me/sessions");
  const { busy, error: failure, run } = useAction();
  const [changing, setChanging] = useState(false);
  const [changed, setChanged] = useState(false);

  async function revoke(id: number) {
    if (await run(() => api(`/api/me/sessions/${id}`, { method: "DELETE" }))) reload();
  }

  return (
    <Page title="Hồ sơ của tôi">
      <div className="max-w-190 space-y-8">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={me.full_name} />
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl leading-8">{me.full_name}</h1>
            <p className="break-words text-secondary">
              {ROLES[me.role]} · {me.department} · {me.email}
            </p>
          </div>
          <Button icon={KeyRound} onClick={() => setChanging(true)}>
            Đổi mật khẩu
          </Button>
        </div>
        {changed && (
          <p role="status" className="rounded-md bg-success-subtle px-4 py-3 text-success">
            Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.
          </p>
        )}

        <section>
          <h2 className="text-xl leading-7">Thiết bị đang đăng nhập</h2>
          {failure && <Notice>{failure}</Notice>}
          {!data ? (
            <Loading error={error} reload={reload} />
          ) : (
            data.map((s) => (
              <Row
                key={s.id}
                icon={<Monitor size={18} aria-hidden />}
                title={browserName(s.user_agent)}
                note={`Hoạt động ${ago(s.last_seen_at)} · ${s.ip ?? "không rõ IP"}`}
              >
                {s.current ? (
                  <Badge tone="success" dot>
                    Phiên này
                  </Badge>
                ) : (
                  <Button variant="link" busy={busy} onClick={() => void revoke(s.id)}>
                    Đăng xuất
                  </Button>
                )}
              </Row>
            ))
          )}
        </section>

        {me.document_grants.length > 0 && (
          <section>
            <h2 className="text-xl leading-7">Quyền đọc thêm</h2>
            {me.document_grants.map((g) => (
              <Row
                key={g.department}
                icon={<FileText size={18} aria-hidden />}
                title={`Tài liệu ${g.department}`}
                note={`Đến ${dateTime(g.expires_at)}`}
              />
            ))}
          </section>
        )}

        <section>
          <h2 className="text-xl leading-7">Trò chuyện</h2>
          <Row
            icon={<History size={18} aria-hidden />}
            title="Lịch sử trò chuyện"
            note={`Chỉ mình bạn xem được trong ứng dụng. Tự xóa sau ${me.conversation_days} ngày không dùng.`}
          />
        </section>
      </div>
      {changing && (
        <Dialog title="Đổi mật khẩu" onClose={() => setChanging(false)}>
          <PasswordForm
            onDone={() => {
              setChanging(false);
              setChanged(true);
              reload();
            }}
          />
        </Dialog>
      )}
    </Page>
  );
}

function Row({
  icon,
  title,
  note,
  children,
}: {
  icon: ReactNode;
  title: string;
  note: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-4 border-b py-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-brand-subtle text-brand">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        <p className="text-xs text-secondary">{note}</p>
      </div>
      {children}
    </div>
  );
}
