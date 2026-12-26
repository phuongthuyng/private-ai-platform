"use client";

import { Check, Plus, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { AdminPage } from "@/components/admin-page";
import { PageTitle } from "@/components/page";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  Field,
  Loading,
  Notice,
  Table,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { APPS } from "@/lib/format";
import type { App, Department } from "@/lib/types";

export default function DepartmentsPage() {
  return (
    <AdminPage href="/admin/departments" title="Phòng ban">
      <Departments />
    </AdminPage>
  );
}

function Departments() {
  const { data, error, reload } = useApi<Department[]>("/api/admin/departments");
  const [open, setOpen] = useState<Department | "new" | null>(null);
  if (!data) return <Loading error={error} reload={reload} />;

  return (
    <>
      <PageTitle
        title="Phòng ban và quyền xem tài liệu"
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setOpen("new")}>
            Thêm phòng ban
          </Button>
        }
      >
        Hàng là người hỏi, cột là kho tài liệu. Thay đổi có hiệu lực ngay từ câu hỏi tiếp theo.
      </PageTitle>
      <Table head={["Phòng ban", "Dùng chung", ...data.map((d) => d.name), ""]}>
        {data.map((reader) => (
          <tr key={reader.id}>
            <td>
              <p className="font-medium">{reader.name}</p>
              <p className="text-xs text-secondary">{reader.active_users} người</p>
            </td>
            <td>
              <Check size={18} aria-label="Được xem" className="text-brand" />
            </td>
            {data.map((owner) => (
              <td key={owner.id}>
                {owner.id === reader.id ? (
                  <Badge tone="brand">Của phòng</Badge>
                ) : reader.readable_departments.includes(owner.id) ? (
                  <Check size={18} aria-label="Được xem" className="text-brand" />
                ) : (
                  <X size={18} aria-label="Không được xem" className="text-tertiary opacity-50" />
                )}
              </td>
            ))}
            <td className="text-right">
              <Button
                variant="link"
                aria-label={`Sửa ${reader.name}`}
                onClick={() => setOpen(reader)}
              >
                Sửa
              </Button>
            </td>
          </tr>
        ))}
      </Table>
      <Card className="bg-canvas">
        <h2 className="font-sans text-base tracking-normal">Quyền được áp dụng như thế nào</h2>
        <p className="mt-1 text-secondary">
          Quyền nằm ngay trong câu lệnh tìm kiếm, nên đoạn văn bản ngoài quyền không bao giờ được đưa
          cho model AI. Trưởng phòng quản lý tài liệu của phòng mình. Quản trị viên không tự động
          đọc được nội dung của phòng khác.
        </p>
      </Card>
      {open && (
        <DepartmentDialog
          department={open === "new" ? undefined : open}
          others={data.filter((d) => open === "new" || d.id !== open.id)}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            reload();
          }}
        />
      )}
    </>
  );
}

function toggled<T>(set: Set<T>, item: T): Set<T> {
  const next = new Set(set);
  if (!next.delete(item)) next.add(item);
  return next;
}

function DepartmentDialog({
  department,
  others,
  onClose,
  onDone,
}: {
  department?: Department;
  others: Department[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, error, run } = useAction();
  const [name, setName] = useState(department?.name ?? "");
  const [readable, setReadable] = useState(new Set(department?.readable_departments));
  const [apps, setApps] = useState(new Set(department?.apps));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const saved = await run(async () => {
      const before = new Set(department?.readable_departments);
      let id = department?.id;
      if (id === undefined) {
        const body = { name };
        const created = await api<Department>("/api/admin/departments", { method: "POST", body });
        id = created.id;
      } else if (name !== department?.name) {
        await api(`/api/admin/departments/${id}`, { method: "PATCH", body: { name } });
      }
      // Only what changed is sent, so the audit log stays meaningful.
      if (readable.symmetricDifference(before).size) {
        await api(`/api/admin/departments/${id}/readable`, {
          method: "PUT",
          body: { department_ids: [...readable] },
        });
      }
      if (apps.symmetricDifference(new Set(department?.apps)).size) {
        await api(`/api/admin/departments/${id}/apps`, {
          method: "PUT",
          body: { apps: [...apps] },
        });
      }
    });
    if (saved) onDone();
  }

  return (
    <Dialog title={department ? "Sửa phòng ban" : "Thêm phòng ban"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <Field
          label="Tên phòng ban"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          required
        />
        {others.length > 0 && (
          <fieldset className="space-y-2.5">
            <legend className="mb-2 font-medium">Được xem thêm tài liệu của</legend>
            {others.map((d) => (
              <Checkbox
                key={d.id}
                label={d.name}
                checked={readable.has(d.id)}
                onChange={() => setReadable(toggled(readable, d.id))}
              />
            ))}
            <p className="text-xs text-tertiary">
              Gồm cả tài liệu Mật và Tối mật của phòng đó. Mọi thay đổi được ghi vào nhật ký.
            </p>
          </fieldset>
        )}
        <fieldset className="space-y-2.5">
          <legend className="mb-2 font-medium">Ứng dụng của phòng</legend>
          {(Object.keys(APPS) as App[]).map((app) => (
            <Checkbox
              key={app}
              label={APPS[app]}
              checked={apps.has(app)}
              onChange={() => setApps(toggled(apps, app))}
            />
          ))}
          <p className="text-xs text-tertiary">
            Trưởng phòng nào cũng dùng được Phân tích bảng tính.
          </p>
        </fieldset>
        {error && <Notice>{error}</Notice>}
        <DialogActions>
          <Button onClick={onClose}>Hủy</Button>
          <Button type="submit" variant="primary" busy={busy}>
            {department ? "Lưu" : "Thêm phòng ban"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
