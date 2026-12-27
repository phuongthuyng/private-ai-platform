import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import TicketPage from "@/app/(app)/support/view/page";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("id=1") }));
vi.mock("@/components/app-context", () => ({ useApp: () => ({ me: { id: 9 } }) }));
vi.mock("@/components/page", () => ({
  Page: ({ children }: { children: React.ReactNode }) => children,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("offers the draft, sends only on request and survives the new message", async () => {
  // Newer browsers return a promise here, which must not reach React.
  Element.prototype.scrollIntoView = (() => Promise.resolve()) as never;
  const at = "2026-12-23T09:00:00Z";
  const ticket = {
    id: 1,
    title: "VPN lỗi",
    description: "Báo mã 720",
    requester: "Khoa",
    requester_id: 5,
    department: "Kinh doanh",
    status: "new",
    created_at: at,
    due_at: at,
    job_status: "done",
    ai: { category: "network", priority: "medium", reason: "Có thể sai DNS", draft: "Bạn thử lại DNS." },
    messages: [] as object[],
  };
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/agents")) return Response.json([]);
      if (url.endsWith("/access")) return Response.json(null);
      if (init?.method === "POST") {
        const body = JSON.parse(init.body as string);
        sent.push(body);
        ticket.messages = [{ id: 1, author: "IT", author_id: 9, created_at: at, ...body }];
        return Response.json({}, { status: 201 });
      }
      return Response.json({ ...ticket });
    }),
  );

  render(<TicketPage />);
  const box = await screen.findByLabelText<HTMLTextAreaElement>("Tin nhắn");
  expect(box.value).toBe("Bạn thử lại DNS.");
  expect(sent).toEqual([]);

  await userEvent.click(screen.getByRole("button", { name: "Gửi trả lời" }));
  await act(async () => {});
  expect(sent).toEqual([{ content: "Bạn thử lại DNS.", internal: false }]);
  expect(await screen.findByText("Bạn thử lại DNS.", { selector: "p" })).toBeTruthy();
  expect(box.value).toBe("");
});
