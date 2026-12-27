import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import ApprovalsPage from "@/app/(app)/approvals/page";
import OnboardingViewPage from "@/app/(app)/onboarding/view/page";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("id=3") }));
vi.mock("@/components/page", () => ({
  Page: ({ children }: { children: React.ReactNode }) => children,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("lists what will happen, and sends the decision for the version on the screen", async () => {
  const at = "2026-12-23T09:00:00Z";
  const workflow = {
    id: 3,
    kind: "access",
    status: "waiting",
    version: 2,
    job_status: "done",
    ticket_id: 8,
    submitted_by_name: "Khoa",
    submitted_at: at,
    can_decide: true,
    data: { person: "Lan", department: "Kinh doanh", days: 30, reason: "Đối chiếu công nợ" },
    access: { person_department: "Kế toán", documents: { secret: 2 }, expires_at: null },
    steps: [
      {
        id: 1,
        action: "grant_documents",
        args: { person: "Lan", department: "Kinh doanh", days: 30 },
        status: "pending",
        result: {},
      },
    ],
  };
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        sent.push([url, JSON.parse(init.body as string)]);
        return new Response(null, { status: 204 });
      }
      return Response.json(url.includes("scope=") ? [workflow] : workflow);
    }),
  );

  render(<ApprovalsPage />);
  expect(await screen.findByText("Cho Lan đọc tài liệu Kinh doanh trong 30 ngày")).toBeTruthy();
  expect(screen.getByText("Đối chiếu công nợ")).toBeTruthy();

  const reject = screen.getByRole<HTMLButtonElement>("button", { name: "Từ chối" });
  expect(reject.disabled).toBe(true);
  await userEvent.type(screen.getByLabelText(/Ghi chú/), "Chưa cần");
  expect(reject.disabled).toBe(false);
  expect(sent).toEqual([]);

  await userEvent.click(reject);
  expect(sent).toEqual([
    ["/api/workflows/3/decision", { approve: false, note: "Chưa cần", version: 2 }],
  ]);
});

it("says not found when the code belongs to an access request", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ id: 3, kind: "access", status: "waiting", job_status: "done", data: {} }),
    ),
  );
  render(<OnboardingViewPage />);
  expect(await screen.findByText(/Không tìm thấy/)).toBeTruthy();
});
