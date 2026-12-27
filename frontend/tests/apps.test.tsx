import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Answer } from "@/components/answer";
import { ColumnCheck } from "@/components/column-check";
import { TicketDialog } from "@/components/ticket-dialog";
import { readSteps } from "@/lib/chat";
import { parseMoney } from "@/lib/format";
import { activeHref, mainPages } from "@/lib/nav";
import { isUrgent, timeLeft } from "@/lib/tickets";
import type { Column, Me, SheetDetail, Ticket } from "@/lib/types";

// jsdom has no dialogs.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function sentBodies(reply: unknown = {}) {
  const fetch = vi.fn(async () => Response.json(reply));
  vi.stubGlobal("fetch", fetch);
  return () =>
    fetch.mock.calls.map((call) =>
      JSON.parse((call as unknown as [string, RequestInit])[1].body as string),
    );
}

describe("menu", () => {
  it("only shows the apps of the person", () => {
    const paths = (apps: Me["apps"]) => mainPages(apps, "user").map((p) => p.href);
    expect(paths([])).toEqual(["/", "/documents", "/apps", "/support"]);
    expect(paths(["helpdesk"])).toContain("/support/queue");
    expect(paths(["helpdesk"])).not.toContain("/invoices");
    expect(mainPages([], "dept_manager").map((p) => p.href)).toContain("/approvals");
  });

  it("marks the closest page as current", () => {
    const pages = mainPages(["helpdesk", "invoices"], "user");
    expect(activeHref(pages, "/support/queue")).toBe("/support/queue");
    expect(activeHref(pages, "/support/view")).toBe("/support");
    expect(activeHref(pages, "/invoices/view")).toBe("/invoices");
    expect(activeHref(pages, "/")).toBe("/");
    expect(activeHref(pages, "/profile")).toBeUndefined();
  });
});

describe("readSteps", () => {
  it("separates the steps from the text around them", () => {
    expect(readSteps("Thử lần lượt:\n1. **Tắt** VPN\n2. Bật lại\n   rồi đăng nhập\n\nNếu vẫn lỗi, báo IT.")).toEqual({
      before: "Thử lần lượt:",
      steps: ["Tắt VPN", "Bật lại\nrồi đăng nhập"],
      after: "Nếu vẫn lỗi, báo IT.",
    });
  });

  it("leaves other answers as they are", () => {
    expect(readSteps("Gọi số 1080.")).toBeNull();
    expect(readSteps("1. Chỉ một ý")).toBeNull();
  });
});

describe("IT answer", () => {
  it("shows steps to tick off, and still no links", async () => {
    const { container } = render(
      <Answer
        message={{ role: "assistant", content: "1. Mở [VPN](https://evil.test)\n2. Đăng nhập" }}
        phase={null}
        me={{ readable_departments: [] as string[] } as Me}
        asSteps
        onOpenSources={() => {}}
      />,
    );
    const [first] = screen.getAllByRole("checkbox");
    await userEvent.click(first);
    expect((first as HTMLInputElement).checked).toBe(true);
    expect(container.querySelector("a")).toBeNull();
  });
});

describe("TicketDialog", () => {
  it("starts from the question and sends what was typed", async () => {
    const sent = sentBodies();
    const done = vi.fn();
    render(
      <TicketDialog title="VPN lỗi" description="Báo mã 720" onClose={() => {}} onDone={done} />,
    );
    await userEvent.type(screen.getByLabelText("Thiết bị (nếu có)"), "LAP-01");
    await userEvent.click(screen.getByRole("button", { name: "Gửi yêu cầu" }));
    expect(sent()).toEqual([{ title: "VPN lỗi", description: "Báo mã 720", device: "LAP-01" }]);
    expect(done).toHaveBeenCalled();
  });
});

describe("time left", () => {
  const now = Date.parse("2026-12-23T09:00:00Z");
  const ticket = (due_at: string, status = "new") => ({ due_at, status }) as Ticket;

  it("tells late from nearly late", () => {
    expect(timeLeft(ticket("2026-12-23T08:30:00Z"), now)).toEqual({
      text: "Quá hạn 30 phút",
      tone: "danger",
    });
    expect(timeLeft(ticket("2026-12-23T09:20:00Z"), now).tone).toBe("warning");
    expect(timeLeft(ticket("2026-12-23T12:00:00Z"), now)).toEqual({
      text: "Còn 3 giờ",
      tone: "neutral",
    });
  });

  it("does not count closed tickets as late", () => {
    expect(isUrgent(ticket("2026-12-23T08:30:00Z"), now)).toBe(true);
    expect(isUrgent(ticket("2026-12-23T08:30:00Z", "done"), now)).toBe(false);
  });
});

describe("parseMoney", () => {
  it("reads amounts as they are shown", () => {
    expect(parseMoney("48.600.000")).toBe(48_600_000);
    expect(parseMoney("1.234,56 đ")).toBe(1234.56);
  });

  it("refuses anything else instead of guessing", () => {
    for (const text of ["", "abc", "-5", "12,345,678"]) expect(parseMoney(text)).toBeNaN();
  });
});

describe("ColumnCheck", () => {
  const column = (index: number, type: Column["type"], bad_rows: number[] = []): Column => ({
    index,
    name: `Cột ${index}`,
    type,
    example: "",
    distinct: 2,
    bad_count: bad_rows.length,
    bad_rows,
  });
  const sheet = {
    id: 5,
    row_count: 9,
    sheet: "",
    sheet_count: 1,
    report: null,
    columns: [column(1, "date"), column(2, "category"), column(3, "amount", [10, 11])],
    suggested: { amount: 3, group: 2, date: 1, description: null },
    months: ["2026-12", "2026-11"],
  } as unknown as SheetDetail;

  it("names the bad rows and asks for the suggested report", async () => {
    const sent = sentBodies();
    render(<ColumnCheck sheet={sheet} onDone={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain("dòng 10, 11");
    await userEvent.click(screen.getByRole("button", { name: "Lập báo cáo" }));
    expect(sent()).toEqual([
      { amount: 3, group: 2, date: 1, description: null, month: "2026-12" },
    ]);
  });
});
