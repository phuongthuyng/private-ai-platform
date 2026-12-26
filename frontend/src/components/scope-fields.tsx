"use client";

import { CONFIDENTIALITY } from "@/lib/format";
import type { Confidentiality } from "@/lib/types";
import { Checkbox, SelectField } from "./ui";

export interface Scope {
  company_wide: boolean;
  confidentiality: Confidentiality;
}


/** Who can read a document. Confidential ones can never be open to the whole company. */
export function ScopeFields({
  scope: { company_wide, confidentiality },
  onChange,
  department,
}: {
  scope: Scope;
  onChange: (scope: Scope) => void;
  department?: string;
}) {
  const restricted = confidentiality === "confidential" || confidentiality === "secret";
  return (
    <div className="space-y-4">
      <SelectField
        label="Mức bảo mật"
        value={confidentiality}
        onChange={(e) => {
          const next = e.target.value as Confidentiality;
          const closed = next === "confidential" || next === "secret";
          onChange({ confidentiality: next, company_wide: company_wide && !closed });
        }}
      >
        {Object.entries(CONFIDENTIALITY).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <div className="space-y-1.5">
        <Checkbox
          label="Cho toàn công ty xem và hỏi"
          checked={company_wide}
          disabled={restricted}
          onChange={(e) => onChange({ confidentiality, company_wide: e.target.checked })}
        />
        <p className="text-xs text-tertiary">
          {restricted
            ? "Tài liệu Mật và Tối mật không thể mở cho toàn công ty."
            : `Nếu không chọn, chỉ phòng ${department ?? "sở hữu"} và các phòng được cấp quyền xem được.`}
        </p>
      </div>
    </div>
  );
}
