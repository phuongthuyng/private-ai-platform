"use client";

import { ArrowRight, Lock } from "lucide-react";
import { useState } from "react";
import { AdminPage } from "@/components/admin-page";
import { PageTitle } from "@/components/page";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogActions,
  Loading,
  Notice,
  SelectField,
  Table,
  type Tone,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { bytes } from "@/lib/format";
import type { Models, Purpose } from "@/lib/types";

const PURPOSES: Record<Purpose, string> = { chat: "Hỏi tự do", documents: "Hỏi đáp tài liệu" };
const FIT: Record<Models["models"][number]["verdict"], { label: string; tone: Tone }> = {
  fast: { label: "Chạy trên GPU", tone: "success" },
  slow: { label: "Chạy trên CPU", tone: "warning" },
  insufficient: { label: "Không đủ bộ nhớ", tone: "danger" },
};

/** These turn text into vectors and cannot answer. */
const isEmbedding = (name: string) => /embed|bge/.test(name);

export default function ModelsPage() {
  return (
    <AdminPage href="/admin/models" title="Model & Gateway">
      <ModelsView />
    </AdminPage>
  );
}

function ModelsView() {
  const { data, error, reload } = useApi<Models>("/api/admin/models");
  const [editing, setEditing] = useState<Purpose | null>(null);
  if (!data) return <Loading error={error} reload={reload} />;
  const purposes = Object.keys(PURPOSES) as Purpose[];

  return (
    <>
      <PageTitle title="Model đang phục vụ">
        Ứng dụng gọi qua Gateway, nên đổi model không cần sửa code. RAM còn trống{" "}
        {bytes(data.free_ram)}
        {data.free_vram > 0 && `, VRAM còn trống ${bytes(data.free_vram)}`}.
      </PageTitle>
      <Table head={["Model", "Dùng cho", "Bộ nhớ cần", "Vừa máy chủ", "Trạng thái"]}>
        {[...data.models]
          .sort((a, b) => Number(b.installed) - Number(a.installed))
          .map((m) => {
            const uses = isEmbedding(m.name)
              ? ["Tìm trong tài liệu"]
              : purposes.filter((p) => data.routes[p] === m.name).map((p) => PURPOSES[p]);
            // A loaded model already has its memory.
            const fit = FIT[m.loaded && m.verdict === "insufficient" ? "slow" : m.verdict];
            return (
              <tr key={m.name}>
                <td>
                  <p className="font-medium">{m.name}</p>
                  <p className="text-xs text-secondary">{bytes(m.size)}</p>
                </td>
                <td>{uses.length ? uses.join(", ") : "–"}</td>
                <td>{bytes(m.required)}</td>
                <td>
                  <Badge tone={fit.tone}>{fit.label}</Badge>
                </td>
                <td>
                  <Badge tone={m.loaded ? "success" : m.installed ? "info" : "neutral"} dot>
                    {m.loaded ? "Đang chạy" : m.installed ? "Đã tải về" : "Chưa tải"}
                  </Badge>
                </td>
              </tr>
            );
          })}
      </Table>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="space-y-3">
          <h2 className="font-sans text-base tracking-normal">Quy tắc định tuyến</h2>
          <ul>
            {purposes.map((purpose) => (
              <li key={purpose} className="flex items-center gap-3 py-1">
                <span className="flex-1 text-secondary">{PURPOSES[purpose]}</span>
                <ArrowRight size={16} aria-hidden className="text-tertiary" />
                <span className="flex-1 font-medium">{data.routes[purpose]}</span>
                <Button
                  variant="link"
                  aria-label={`Đổi model cho ${PURPOSES[purpose]}`}
                  onClick={() => setEditing(purpose)}
                >
                  Đổi
                </Button>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="space-y-2 bg-canvas">
          <h2 className="flex items-center gap-2 font-sans text-base tracking-normal">
            <Lock size={18} aria-hidden className="text-brand" /> Chỉ dùng model nội bộ
          </h2>
          <p className="text-secondary">
            Máy chủ model không có đường ra internet, nên câu hỏi và tài liệu không rời khỏi công
            ty. Vì vậy model mới phải do IT tải trên máy chủ bằng lệnh:
          </p>
          <code className="block overflow-x-auto rounded-md bg-surface px-3 py-2 font-mono text-xs">
            docker compose run --rm model-pull &lt;tên model&gt;
          </code>
        </Card>
      </div>
      {editing && (
        <RouteDialog
          purpose={editing}
          models={data}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </>
  );
}

function RouteDialog({
  purpose,
  models,
  onClose,
  onDone,
}: {
  purpose: Purpose;
  models: Models;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, error, run } = useAction();
  const [model, setModel] = useState(models.routes[purpose]);
  const choices = models.models.filter((m) => m.installed && !isEmbedding(m.name));

  async function save() {
    const saved = await run(() =>
      api(`/api/admin/routes/${purpose}`, { method: "PUT", body: { model } }),
    );
    if (saved) onDone();
  }
  return (
    <Dialog title={`Model cho ${PURPOSES[purpose].toLowerCase()}`} onClose={onClose}>
      <div className="space-y-4">
        <SelectField label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
          {choices.map((m) => (
            <option
              key={m.name}
              value={m.name}
              disabled={m.verdict === "insufficient" && !m.loaded}
            >
              {m.name}
              {m.verdict === "insufficient" && !m.loaded ? " (không đủ bộ nhớ)" : ""}
            </option>
          ))}
        </SelectField>
        <p className="text-xs text-secondary">
          Áp dụng từ câu hỏi tiếp theo. Câu hỏi đầu tiên sẽ chậm hơn vì phải nạp model vào bộ nhớ.
        </p>
        {error && <Notice>{error}</Notice>}
        <DialogActions>
          <Button onClick={onClose}>Hủy</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={model === models.routes[purpose]}
            onClick={() => void save()}
          >
            Đổi model
          </Button>
        </DialogActions>
      </div>
    </Dialog>
  );
}
