import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import IncidentPage from "@/app/(app)/admin/incidents/view/page";
import MonitoringPage from "@/app/(app)/admin/monitoring/page";
import { duration } from "@/lib/incidents";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("id=3") }));
vi.mock("@/components/admin-page", () => ({
  AdminPage: ({ children }: { children: React.ReactNode }) => children,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Answers by the start of the address. Returns what the page sends. */
function serve(answers: Record<string, unknown>) {
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        sent.push([url, JSON.parse(init.body as string)]);
        return new Response(null, { status: 204 });
      }
      return Response.json(answers[Object.keys(answers).find((path) => url.startsWith(path))!]);
    }),
  );
  return sent;
}

const at = "2026-12-27T03:00:00Z";
const log = { at, service: "backend", level: "ERROR", text: "Ollama is unreachable" };
const incident = {
  id: 3,
  alert: "DependencyDown",
  severity: "critical",
  title: "Ứng dụng không kết nối được ollama",
  target: "ollama",
  status: "open",
  started_at: at,
  resolved_at: null,
  summary: null,
  conclusion: null,
  closed_by_name: null,
  closed_at: null,
  job_status: "queued",
  job_error: null,
  evidence: null,
  steps: ["Xem container ollama còn chạy không"],
};

it("names the services that are down", async () => {
  const service = { version: "1.0", started_at: at };
  serve({
    "/api/admin/monitoring": {
      enabled: true,
      services: [
        { name: "backend", up: true, ...service },
        { name: "ollama", up: false, version: null, started_at: null },
      ],
      cpu: { percent: 12.4, cores: 8 },
      memory: { percent: 91, total: 8e9 },
      disk: { percent: null, total: null },
    },
    "/api/admin/logs": [log],
  });
  render(<MonitoringPage />);
  expect(await screen.findByText(/1 trong 2 dịch vụ không phản hồi/)).toBeTruthy();
  expect(screen.getByText("91% của 8 GB")).toBeTruthy();
  expect(screen.getByText("chưa có số liệu")).toBeTruthy();
  expect(await screen.findByText("Ollama is unreachable")).toBeTruthy();
});

it("says how to turn monitoring on when it is off", async () => {
  serve({ "/api/admin/monitoring": { enabled: false } });
  render(<MonitoringPage />);
  expect(await screen.findByText("Chưa bật giám sát")).toBeTruthy();
});

it("cannot close an incident while the alert lasts", async () => {
  serve({ "/api/admin/incidents/3": incident });
  render(<IncidentPage />);
  expect(await screen.findByText(/Cảnh báo vẫn còn/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Đóng sự cố" })).toBeNull();
  expect(screen.getByText("Đang đọc nhật ký quanh lúc xảy ra…")).toBeTruthy();
});

it("shows the logs behind the summary, and saves the conclusion", async () => {
  const sent = serve({
    "/api/admin/incidents/3": {
      ...incident,
      status: "resolved",
      resolved_at: "2026-12-27T03:12:00Z",
      job_status: "done",
      summary: "Máy chủ model dừng.",
      evidence: {
        measures: [{ name: "RAM", before: 60, during: 93 }],
        logs: [log],
        lines_read: 9,
      },
    },
  });
  render(<IncidentPage />);
  expect(await screen.findByText("Máy chủ model dừng.")).toBeTruthy();
  expect(screen.getByText("Ollama is unreachable")).toBeTruthy();
  expect(screen.getByText(/15 phút trước 60%/)).toBeTruthy();
  await userEvent.type(screen.getByLabelText("Nguyên nhân và cách xử lý"), "Hết RAM");
  await userEvent.click(screen.getByRole("button", { name: "Đóng sự cố" }));
  expect(sent).toEqual([["/api/admin/incidents/3/close", { text: "Hết RAM" }]]);
});

it("says why there is no summary", async () => {
  serve({
    "/api/admin/incidents/3": { ...incident, job_status: "failed", job_error: "model_unavailable" },
  });
  render(<IncidentPage />);
  expect(await screen.findByText(/Model AI chưa phản hồi/)).toBeTruthy();
});

it("tells how long something lasted", () => {
  const until = (end: string) => duration("2026-12-27T00:00:00Z", end);
  expect(until("2026-12-27T00:00:30Z")).toBe("dưới 1 phút");
  expect(until("2026-12-27T02:05:00Z")).toBe("2 giờ 5 phút");
  expect(until("2026-12-29T00:10:00Z")).toBe("2 ngày");
});
