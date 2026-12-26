"use client";

import { Upload } from "lucide-react";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import type { Department } from "@/lib/types";
import { useApp } from "./app-context";
import { FileDrop, useUpload } from "./file-drop";
import { type Scope, ScopeFields } from "./scope-fields";
import { Button, Dialog, DialogActions, SelectField } from "./ui";

const ACCEPT = ".pdf,.docx,.xlsx,.csv,.txt,.md";

export function UploadDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { me } = useApp();
  const departments = useApi<Department[]>(me.role === "admin" ? "/api/admin/departments" : null);
  const choices = departments.data ?? [{ id: me.department_id, name: me.department }];
  const [departmentId, setDepartmentId] = useState(me.department_id);
  const [scope, setScope] = useState<Scope>({ company_wide: false, confidentiality: "internal" });
  const upload = useUpload((file) => {
    const body = new FormData();
    body.set("file", file);
    body.set("department_id", String(departmentId));
    body.set("company_wide", String(scope.company_wide));
    body.set("confidentiality", scope.confidentiality);
    return api("/api/documents", { method: "POST", body });
  });
  const { finished, busy, remaining } = upload;

  return (
    <Dialog title="Tải tài liệu lên" onClose={onClose}>
      <div className="space-y-5">
        <p className="text-secondary">
          Hệ thống đọc chữ trong file để trợ lý AI trả lời. File trùng tên trong cùng phòng ban sẽ
          thành phiên bản mới.
        </p>
        <FileDrop upload={upload} accept={ACCEPT} />
        <SelectField
          label="Phòng ban sở hữu"
          value={departmentId}
          disabled={me.role !== "admin"}
          onChange={(e) => setDepartmentId(Number(e.target.value))}
        >
          {choices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </SelectField>
        <ScopeFields
          scope={scope}
          onChange={setScope}
          department={choices.find((d) => d.id === departmentId)?.name}
        />
        <DialogActions>
          <Button onClick={onClose}>{finished ? "Đóng" : "Hủy"}</Button>
          {!finished && (
            <Button
              variant="primary"
              icon={Upload}
              busy={busy}
              disabled={!remaining.length}
              onClick={() => void upload.run().then(onDone)}
            >
              Tải lên
            </Button>
          )}
        </DialogActions>
      </div>
    </Dialog>
  );
}
