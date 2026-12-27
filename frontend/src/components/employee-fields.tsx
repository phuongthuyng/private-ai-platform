import type { NewEmployee } from "@/lib/types";
import { Field, SelectField, TextField } from "./ui";

export const CONTRACTS = [
  "Thử việc 2 tháng",
  "Thực tập",
  "Hợp đồng xác định thời hạn",
  "Hợp đồng không xác định thời hạn",
];

export type EmployeeForm = Pick<
  NewEmployee,
  "full_name" | "position" | "department_id" | "start_date" | "contract" | "note"
>;

/** What HR knows about a new employee. Read back with FormData. */
export function EmployeeFields({
  departments,
  value,
  onDepartment,
}: {
  departments: { id: number; name: string }[];
  value?: EmployeeForm;
  onDepartment?: (id: number) => void;
}) {
  const contracts =
    value && !CONTRACTS.includes(value.contract) ? [value.contract, ...CONTRACTS] : CONTRACTS;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          name="full_name"
          label="Họ và tên"
          defaultValue={value?.full_name}
          maxLength={120}
          required
        />
        <Field
          name="position"
          label="Vị trí"
          defaultValue={value?.position}
          maxLength={120}
          required
        />
        <SelectField
          name="department_id"
          label="Phòng ban"
          defaultValue={value?.department_id ?? ""}
          onChange={(e) => onDepartment?.(Number(e.target.value))}
          required
        >
          <option value="" disabled>
            Chọn phòng ban
          </option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </SelectField>
        <Field
          name="start_date"
          type="date"
          label="Ngày bắt đầu"
          defaultValue={value?.start_date}
          required
        />
        <SelectField name="contract" label="Loại hợp đồng" defaultValue={value?.contract}>
          {contracts.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </SelectField>
      </div>
      <TextField
        name="note"
        label="Ghi chú"
        hint="Thiết bị cần có, tài liệu phòng khác cần đọc. AI đọc phần này để lập danh sách việc."
        placeholder="Ví dụ: Cần laptop và màn hình. Cần đọc tài liệu của phòng Kinh doanh."
        defaultValue={value?.note}
        maxLength={1_000}
        rows={3}
      />
    </>
  );
}

export function readEmployee(form: FormData): EmployeeForm {
  const text = (name: string) => String(form.get(name) ?? "");
  return {
    full_name: text("full_name"),
    position: text("position"),
    department_id: Number(text("department_id")),
    start_date: text("start_date"),
    contract: text("contract"),
    note: text("note"),
  };
}
