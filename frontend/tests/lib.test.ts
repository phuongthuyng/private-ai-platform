// @vitest-environment node
import { describe, expect, it } from "vitest";
import { describe as describeEntry } from "@/lib/audit";
import { applyEvent, markNumbers, readEvents, shownSources } from "@/lib/chat";
import { toCsv } from "@/lib/csv";
import { ApiError } from "@/lib/errors";
import { ago, initials, matches } from "@/lib/format";
import { adminPages } from "@/lib/nav";
import type { AuditEntry, ChatEvent, Source } from "@/lib/types";

function stream(...parts: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      parts.forEach((p) => controller.enqueue(p));
      controller.close();
    },
  });
}

async function collect(body: ReadableStream<Uint8Array>) {
  const events: ChatEvent[] = [];
  for await (const event of readEvents(body)) events.push(event);
  return events;
}

const source = (index: number) => ({ index, name: `${index}.txt` }) as Source;

describe("streamed answers", () => {
  it("survives packets that split an event or a Vietnamese letter", async () => {
    const bytes = new TextEncoder().encode(
      'data: {"token":"Nghỉ "}\n\ndata: {"token":"phép"}\n\ndata: {"done":true}\n\n',
    );
    const expected = [{ token: "Nghỉ " }, { token: "phép" }, { done: true }];
    for (let size = 1; size < 8; size++) {
      const parts = [];
      for (let i = 0; i < bytes.length; i += size) parts.push(bytes.slice(i, i + size));
      expect(await collect(stream(...parts))).toEqual(expected);
    }
  });

  it("builds the message from its events", () => {
    const events: ChatEvent[] = [
      { sources: [source(1), source(2)] },
      { status: "queued" },
      { token: "12 " },
      { token: "ngày" },
      { done: true, found: true, cited: [2] },
    ];
    const message = events.reduce(applyEvent, { role: "assistant", content: "" });
    expect(message).toEqual({
      role: "assistant",
      content: "12 ngày",
      sources: [source(1), source(2)],
      found: true,
      cited: [2],
    });
    expect(shownSources(message)).toEqual([source(2)]);
    expect(shownSources({ ...message, cited: [] })).toHaveLength(2);
  });

  it("marks only whole numbers that are in the answer", () => {
    const marked = markNumbers("Lương 18.500.000, thưởng 18 triệu", "Mức 18 triệu")
      .filter((part) => part.marked)
      .map((part) => part.text);
    expect(marked).toEqual(["18"]);
  });
});

describe("menu", () => {
  it("only offers the pages the API allows for the role", () => {
    expect(adminPages("user")).toEqual([]);
    expect(adminPages("dept_manager").map((p) => p.href)).toEqual(["/admin/users", "/admin/usage"]);
    expect(adminPages("admin")).toHaveLength(7);
  });
});

describe("text", () => {
  it("searches without accents or case", () => {
    expect(matches("Quy trình Đề nghị thanh toán.docx", "de nghi")).toBe(true);
    expect(matches("Nội quy", "lương")).toBe(false);
  });

  it("shows names and times", () => {
    expect(initials("Nguyễn Văn An")).toBe("NA");
    expect(initials("Thùy")).toBe("T");
    const now = Date.parse("2026-01-02T12:00:00Z");
    expect(ago("2026-01-02T11:59:50Z", now)).toBe("vừa xong");
    expect(ago("2026-01-02T11:55:00Z", now)).toBe("5 phút trước");
  });

  it("explains errors with their details", () => {
    expect(new ApiError(413, "file_too_large", { max_mb: 50 }).message).toContain("50 MB");
    expect(new ApiError(500, "something_new").message).toContain("liên hệ IT");
  });
});

describe("CSV", () => {
  it("does not let a cell run as a formula in Excel", () => {
    expect(toCsv([["=HYPERLINK(1)", 'a"b', 5, null]])).toBe('\uFEFF"\'=HYPERLINK(1)","a""b",5,""');
  });
});

describe("audit log", () => {
  const entry = (action: string, detail: object, target: string | null = null) =>
    describeEntry({ action, target, detail } as AuditEntry);

  it("says what was blocked and what changed", () => {
    expect(entry("documents.ask", { documents: [], blocked_chunks: 3 }, "9")).toBe(
      "3 đoạn bị loại theo quyền",
    );
    expect(
      entry("user.update", { before: { role: "user" }, after: { role: "admin" } }, "a@b.vn"),
    ).toBe("a@b.vn · vai trò: Nhân viên → Quản trị viên");
  });
});
