"use client";

import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { AdminPage } from "@/components/admin-page";
import { PageTitle } from "@/components/page";
import { type Scope, ScopeFields } from "@/components/scope-fields";
import {
  Badge,
  Button,
  Card,
  Confirm,
  Dialog,
  DialogActions,
  Empty,
  Field,
  IconButton,
  Loading,
  Notice,
  SelectField,
  Table,
  type Tone,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { fileError } from "@/lib/errors";
import { ago, CONFIDENTIALITY } from "@/lib/format";
import type { Department, FolderSource } from "@/lib/types";

const POLL_MS = 4_000;

export default function SourcesPage() {
  return (
    <AdminPage href="/admin/sources" title="Nguồn tài liệu">
      <Sources />
    </AdminPage>
  );
}

const isBusy = (s: FolderSource) => s.sync_requested || s.pending > 0;

function status(s: FolderSource): { label: string; tone: Tone } {
  if (s.sync_requested) return { label: "Đang đồng bộ", tone: "info" };
  if (s.last_error) return { label: "Không đồng bộ được", tone: "danger" };
  if (s.pending) return { label: `Đang đọc ${s.pending} file`, tone: "info" };
  if (s.failed) return { label: `${s.failed} file lỗi`, tone: "warning" };
  return { label: "Đã đồng bộ", tone: "success" };
}

function Sources() {
  const [polling, setPolling] = useState(false);
  const { data, error, reload } = useApi<FolderSource[]>(
    "/api/admin/sources",
    polling ? POLL_MS : undefined,
  );
  if (data && polling !== data.some(isBusy)) setPolling(data.some(isBusy));
  const departments = useApi<Department[]>("/api/admin/departments");
  const [open, setOpen] = useState<FolderSource | "new" | null>(null);
  const { busy, error: failure, run, clearError } = useAction();

  if (!data) return <Loading error={error} reload={reload} />;

  function show(dialog: typeof open) {
    clearError();
    setOpen(dialog);
  }
  async function sync(id: number) {
    if (await run(() => api(`/api/admin/sources/${id}/sync`, { method: "POST" }))) reload();
  }
  async function remove(id: number) {
    if (await run(() => api(`/api/admin/sources/${id}`, { method: "DELETE" }))) {
      setOpen(null);
      reload();
    }
  }

  return (
    <>
      <PageTitle
        title="Nguồn tài liệu"
        actions={
          <Button
            variant="primary"
            icon={Plus}
            disabled={!departments.data}
            onClick={() => show("new")}
          >
            Thêm nguồn
          </Button>
        }
      >
        Tự đồng bộ từ thư mục dùng chung của công ty, không cần tải lên từng file.
      </PageTitle>
      {failure && !open && <Notice>{failure}</Notice>}
      {data.length ? (
        <Table
          head={[
            "Thư mục",
            "Ai được xem",
            "Mức bảo mật",
            "Số tài liệu",
            "Đồng bộ gần nhất",
            "Trạng thái",
            "",
          ]}
        >
          {data.map((s) => (
            <tr key={s.id}>
              <td className="font-medium">{s.path}</td>
              <td>{s.company_wide ? "Toàn công ty" : s.department}</td>
              <td>
                <Badge
                  tone={
                    s.confidentiality === "confidential" || s.confidentiality === "secret"
                      ? "warning"
                      : "neutral"
                  }
                >
                  {CONFIDENTIALITY[s.confidentiality]}
                </Badge>
              </td>
              <td>{s.documents}</td>
              <td>{s.last_sync_at ? ago(s.last_sync_at) : "Chưa lần nào"}</td>
              <td>
                <Badge tone={status(s).tone} dot>
                  {status(s).label}
                </Badge>
              </td>
              <td className="text-right whitespace-nowrap">
                <IconButton
                  icon={RefreshCw}
                  label={`Đồng bộ ${s.path} ngay`}
                  disabled={busy || s.sync_requested}
                  onClick={() => void sync(s.id)}
                />
                <IconButton icon={Trash2} label={`Gỡ ${s.path}`} onClick={() => show(s)} />
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty title="Chưa có nguồn nào">
          Thêm một thư mục trong ổ chung, tài liệu sẽ được đọc trong ít phút.
        </Empty>
      )}
      {data
        .filter((s) => s.last_error)
        .map((s) => (
          <Notice key={s.id} title={`Không đồng bộ được ${s.path}`}>
            {fileError(s.last_error)}. Tài liệu cũ vẫn dùng được, thay
            đổi mới chưa được cập nhật.
          </Notice>
        ))}
      <Card className="bg-canvas">
        <h2 className="font-sans text-base tracking-normal">Cách đồng bộ</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-secondary">
          <li>Hệ thống chỉ có quyền đọc, không sửa hay xóa file gốc.</li>
          <li>Quyền xem theo phòng ban chọn ở đây, không suy ra từ quyền của thư mục.</li>
          <li>File bị xóa khỏi thư mục cũng được gỡ khỏi kết quả tìm kiếm.</li>
        </ul>
      </Card>
      {open === "new" && (
        <SourceDialog
          departments={departments.data ?? []}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            reload();
          }}
        />
      )}
      {open && open !== "new" && (
        <Confirm
          title="Gỡ nguồn tài liệu?"
          action="Gỡ nguồn"
          busy={busy}
          error={failure}
          onConfirm={() => void remove(open.id)}
          onClose={() => setOpen(null)}
        >
          {open.documents} tài liệu từ {open.path} sẽ không còn dùng để trả lời. File gốc trong thư
          mục không bị ảnh hưởng.
        </Confirm>
      )}
    </>
  );
}

function SourceDialog({
  departments,
  onClose,
  onDone,
}: {
  departments: Department[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, error, run } = useAction();
  const [scope, setScope] = useState<Scope>({ company_wide: false, confidentiality: "internal" });
  const [departmentId, setDepartmentId] = useState(departments[0]?.id);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const path = new FormData(event.currentTarget).get("path");
    const body = { path, department_id: departmentId, ...scope };
    if (await run(() => api("/api/admin/sources", { method: "POST", body }))) onDone();
  }
  return (
    <Dialog title="Thêm nguồn tài liệu" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label="Thư mục trong ổ chung"
          name="path"
          placeholder="nhan-su"
          hint="Đường dẫn tính từ thư mục gốc của ổ chung, gồm cả thư mục con."
          maxLength={500}
          required
        />
        <SelectField
          label="Phòng ban sở hữu"
          value={departmentId}
          onChange={(e) => setDepartmentId(Number(e.target.value))}
        >
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </SelectField>
        <ScopeFields
          scope={scope}
          onChange={setScope}
          department={departments.find((d) => d.id === departmentId)?.name}
        />
        {error && <Notice>{error}</Notice>}
        <DialogActions>
          <Button onClick={onClose}>Hủy</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Thêm nguồn
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
