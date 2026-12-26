"use client";

import { KeyRound, Pencil, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { AdminPage } from "@/components/admin-page";
import { useApp } from "@/components/app-context";
import { PageTitle } from "@/components/page";
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  Confirm,
  Dialog,
  DialogActions,
  Empty,
  Field,
  IconButton,
  Loading,
  Notice,
  SearchInput,
  Secret,
  Select,
  SelectField,
  Table,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { ago, matches, ROLES } from "@/lib/format";
import type { Department, User } from "@/lib/types";

type Open =
  | { kind: "create" }
  | { kind: "edit" | "reset"; user: User }
  | { kind: "password"; email: string; password: string };

export default function UsersPage() {
  return (
    <AdminPage href="/admin/users" title="Người dùng">
      <Users />
    </AdminPage>
  );
}

function state(user: User) {
  if (!user.is_active) return { id: "locked", label: "Đã khóa", tone: "danger" } as const;
  if (!user.last_login_at) return { id: "new", label: "Chưa đăng nhập", tone: "warning" } as const;
  return { id: "active", label: "Hoạt động", tone: "success" } as const;
}

function Users() {
  const { me } = useApp();
  const admin = me.role === "admin";
  const users = useApi<User[]>("/api/admin/users");
  const departments = useApi<Department[]>(admin ? "/api/admin/departments" : null);
  const [open, setOpen] = useState<Open | null>(null);
  const [filter, setFilter] = useState({ query: "", department: "", role: "", state: "" });
  const set = (change: Partial<typeof filter>) => setFilter((f) => ({ ...f, ...change }));

  if (!users.data) return <Loading error={users.error} reload={users.reload} />;
  const shown = users.data.filter(
    (u) =>
      matches(`${u.full_name} ${u.email}`, filter.query) &&
      (!filter.department || u.department === filter.department) &&
      (!filter.role || u.role === filter.role) &&
      (!filter.state || state(u).id === filter.state),
  );
  const close = () => setOpen(null);

  return (
    <>
      <PageTitle
        title="Người dùng"
        actions={
          admin && (
            <Button
              variant="primary"
              icon={Plus}
              disabled={!departments.data}
              onClick={() => setOpen({ kind: "create" })}
            >
              Thêm người dùng
            </Button>
          )
        }
      >
        {admin
          ? `${users.data.length} tài khoản · ${departments.data?.length ?? "…"} phòng ban`
          : `${users.data.length} tài khoản của phòng ${me.department}`}
      </PageTitle>
      <div className="flex flex-wrap gap-3">
        <SearchInput
          label="Tìm theo tên hoặc email"
          value={filter.query}
          onChange={(query) => set({ query })}
        />
        {admin && (
          <Select
            aria-label="Phòng ban"
            value={filter.department}
            onChange={(e) => set({ department: e.target.value })}
            className="w-48"
          >
            <option value="">Tất cả phòng ban</option>
            {departments.data?.map((d) => <option key={d.id}>{d.name}</option>)}
          </Select>
        )}
        <Select
          aria-label="Vai trò"
          value={filter.role}
          onChange={(e) => set({ role: e.target.value })}
          className="w-44"
        >
          <option value="">Tất cả vai trò</option>
          {Object.entries(ROLES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Trạng thái"
          value={filter.state}
          onChange={(e) => set({ state: e.target.value })}
          className="w-44"
        >
          <option value="">Mọi trạng thái</option>
          <option value="active">Hoạt động</option>
          <option value="new">Chưa đăng nhập</option>
          <option value="locked">Đã khóa</option>
        </Select>
      </div>
      {shown.length ? (
        <Table
          head={[
            "Người dùng",
            "Phòng ban",
            "Vai trò",
            "Trạng thái",
            "Đăng nhập gần nhất",
            ...(admin ? [""] : []),
          ]}
        >
          {shown.map((u) => (
            <tr key={u.id}>
              <td>
                <div className="flex items-center gap-3">
                  <Avatar name={u.full_name} />
                  <div>
                    <p className="font-medium">{u.full_name}</p>
                    <p className="text-xs text-secondary">{u.email}</p>
                  </div>
                </div>
              </td>
              <td>{u.department}</td>
              <td>
                <Badge tone={u.role === "admin" ? "brand" : "neutral"}>{ROLES[u.role]}</Badge>
              </td>
              <td>
                <Badge tone={state(u).tone} dot>
                  {state(u).label}
                </Badge>
              </td>
              <td className="text-secondary">
                {u.last_login_at ? ago(u.last_login_at) : "–"}
              </td>
              {admin && (
                <td className="text-right whitespace-nowrap">
                  <IconButton
                    icon={KeyRound}
                    label={`Cấp lại mật khẩu cho ${u.full_name}`}
                    onClick={() => setOpen({ kind: "reset", user: u })}
                  />
                  <IconButton
                    icon={Pencil}
                    label={`Sửa ${u.full_name}`}
                    onClick={() => setOpen({ kind: "edit", user: u })}
                  />
                </td>
              )}
            </tr>
          ))}
        </Table>
      ) : (
        <Empty title="Không có người dùng phù hợp">Thử bỏ bớt điều kiện lọc.</Empty>
      )}

      {(open?.kind === "create" || open?.kind === "edit") && (
        <UserDialog
          user={open.kind === "edit" ? open.user : undefined}
          departments={departments.data ?? []}
          onClose={close}
          onDone={(password) => {
            users.reload();
            setOpen(password ? { kind: "password", ...password } : null);
          }}
        />
      )}
      {open?.kind === "reset" && (
        <ResetPassword
          user={open.user}
          onClose={close}
          onDone={(password) => setOpen({ kind: "password", email: open.user.email, password })}
        />
      )}
      {open?.kind === "password" && (
        <Dialog title="Mật khẩu tạm" onClose={close}>
          <div className="space-y-4">
            <Secret label={open.email} value={open.password} />
            <p className="text-secondary">
              Mật khẩu chỉ hiện một lần. Gửi trực tiếp cho người dùng, họ phải đổi ở lần đăng nhập
              đầu tiên.
            </p>
            <DialogActions>
              <Button variant="primary" onClick={close}>
                Xong
              </Button>
            </DialogActions>
          </div>
        </Dialog>
      )}
    </>
  );
}

function UserDialog({
  user,
  departments,
  onClose,
  onDone,
}: {
  user?: User;
  departments: Department[];
  onClose: () => void;
  onDone: (password?: { email: string; password: string }) => void;
}) {
  const { me } = useApp();
  const { busy, error, run } = useAction();
  const [departmentId, setDepartmentId] = useState(user?.department_id ?? departments[0]?.id);
  const department = departments.find((d) => d.id === departmentId);
  const readable = departments.filter((d) => department?.readable_departments.includes(d.id));
  const self = user?.id === me.id;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      full_name: form.get("full_name"),
      role: form.get("role"),
      department_id: departmentId,
    };
    if (user) {
      const is_active = form.get("is_active") === "on";
      const changes = self ? body : { ...body, is_active };
      if (await run(() => api(`/api/admin/users/${user.id}`, { method: "PATCH", body: changes }))) {
        onDone();
      }
      return;
    }
    const email = String(form.get("email"));
    let password = "";
    const created = await run(async () => {
      const result = await api<{ temporary_password: string }>("/api/admin/users", {
        method: "POST",
        body: { ...body, email },
      });
      password = result.temporary_password;
    });
    if (created) onDone({ email, password });
  }

  return (
    <Dialog title={user ? "Sửa người dùng" : "Thêm người dùng"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {user ? (
          <p className="text-secondary">{user.email}</p>
        ) : (
          <Field label="Email công ty" name="email" type="email" maxLength={254} required />
        )}
        <Field
          label="Họ và tên"
          name="full_name"
          defaultValue={user?.full_name}
          maxLength={120}
          required
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Phòng ban"
            value={departmentId}
            onChange={(e) => setDepartmentId(Number(e.target.value))}
          >
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="Vai trò" name="role" defaultValue={user?.role ?? "user"}>
            {Object.entries(ROLES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
        </div>
        <p className="text-xs text-secondary">
          Người này hỏi được tài liệu của{" "}
          {[department?.name, ...readable.map((d) => d.name)].join(", ")} và tài liệu chung.
        </p>
        {user && !self && (
          <div className="space-y-1.5">
            <Checkbox label="Cho phép đăng nhập" name="is_active" defaultChecked={user.is_active} />
            <p className="text-xs text-tertiary">
              Bỏ chọn để khóa tài khoản. Người dùng bị đăng xuất ngay trên mọi thiết bị.
            </p>
          </div>
        )}
        {error && <Notice>{error}</Notice>}
        <DialogActions>
          <Button onClick={onClose}>Hủy</Button>
          <Button type="submit" variant="primary" busy={busy}>
            {user ? "Lưu" : "Thêm người dùng"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function ResetPassword({
  user,
  onClose,
  onDone,
}: {
  user: User;
  onClose: () => void;
  onDone: (password: string) => void;
}) {
  const { busy, error, run } = useAction();
  return (
    <Confirm
      title="Cấp lại mật khẩu?"
      action="Cấp mật khẩu mới"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={() =>
        void run(async () => {
          const path = `/api/admin/users/${user.id}/reset-password`;
          const result = await api<{ temporary_password: string }>(path, { method: "POST" });
          onDone(result.temporary_password);
        })
      }
    >
      {user.full_name} sẽ bị đăng xuất trên mọi thiết bị và phải dùng mật khẩu tạm mới.
    </Confirm>
  );
}
