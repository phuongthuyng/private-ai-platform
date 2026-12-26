type Cell = string | number | null;

/** Text that starts like a formula is quoted, because Excel would run it. */
function cell(value: Cell): string {
  if (typeof value === "number") return String(value);
  const text = value ?? "";
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function toCsv(rows: Cell[][]): string {
  // The byte order mark makes Excel read Vietnamese correctly.
  return "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
}

export function downloadCsv(name: string, rows: Cell[][]): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}
