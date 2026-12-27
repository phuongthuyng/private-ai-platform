import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import OffboardingViewPage from "@/app/(app)/offboarding/view/page";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("id=5") }));
vi.mock("@/components/page", () => ({
  Page: ({ children }: { children: React.ReactNode }) => children,
  PageTitle: ({ actions, children }: Record<string, React.ReactNode>) => (
    <div>
      {children}
      {actions}
    </div>
  ),
}));

// jsdom has no modal dialogs.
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

const ACTIONS = ["lock_account", "revoke_access", "return_equipment", "hand_over", "confirm_return"];
const at = "2026-12-23T09:00:00Z";

/** `done` is how many steps are finished. Returns what the page sends. */
function show(status: string, done = 0) {
  const sent: unknown[] = [];
  const workflow = {
    id: 5,
    kind: "offboarding",
    status,
    version: 1,
    department: "Kế toán",
    job_status: "done",
    submitted_by_name: "An",
    submitted_at: at,
    decided_by_name: "Minh",
    decided_at: status === "waiting" ? null : at,
    can_manage: true,
    approvers: ["Minh"],
    steps_finished: done,
    data: {
      user_id: 9,
      person: "Lan",
      email: "lan@test.vn",
      leave_date: "2999-01-31",
      reason: "Hết hợp đồng",
      equipment: ["laptop"],
    },
    leaver: { role: "user", approvals: 0, tickets: 2, documents: [] },
    steps: ACTIONS.map((action, i) => ({
      id: i + 1,
      action,
      args: { email: "lan@test.vn", equipment: ["laptop"] },
      status: i < done ? "done" : "pending",
      attempts: 0,
      error: null,
      result: i < done ? { ticket_id: 12 } : {},
    })),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!init?.method || init.method === "GET") return Response.json(workflow);
      sent.push([init.method, url, init.body && JSON.parse(init.body as string)]);
      return new Response(null, { status: 204 });
    }),
  );
  render(<OffboardingViewPage />);
  return sent;
}

it("can be changed before the date, and says that it needs a new approval", async () => {
  const sent = show("scheduled");
  await userEvent.click(await screen.findByRole("button", { name: "Đổi ngày" }));
  expect(screen.getByText(/Lần duyệt trước không còn hiệu lực/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Gửi duyệt lại" }));
  expect(sent).toEqual([
    [
      "PUT",
      "/api/offboarding/5",
      { leave_date: "2999-01-31", reason: "Hết hợp đồng", equipment: ["laptop"] },
    ],
  ]);
});

it("offers no way back once the account is locked, and shows that IT is awaited", async () => {
  show("running", 4);
  expect(await screen.findByText("IT xác nhận đã thu hồi")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Hủy yêu cầu" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Đổi ngày" })).toBeNull();
  expect(screen.getAllByText("Đang chờ")).toHaveLength(1);
  expect(screen.getByRole("link", { name: "Xem yêu cầu" }).getAttribute("href")).toBe(
    "/support/view?id=12",
  );
});
