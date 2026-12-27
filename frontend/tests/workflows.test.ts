import { describe, expect, it } from "vitest";
import { describe as describeEntry } from "@/lib/audit";
import type { AuditEntry, Workflow, WorkflowDetail, WorkflowStep } from "@/lib/types";
import {
  currentStep,
  isMoving,
  isOverdue,
  readLines,
  stepEffect,
  stepResult,
  todayValue,
} from "@/lib/workflows";

const step = (values: object) =>
  ({ id: 1, status: "pending", attempts: 0, error: null, result: {}, ...values }) as WorkflowStep;
const workflow = (values: object) =>
  ({ status: "running", job_status: "processing", ...values }) as Workflow;

describe("steps", () => {
  it("says who decides on another department's documents", () => {
    const args = { department_id: 2, department: "Kinh doanh", days: 90 };
    const text = stepEffect(step({ action: "request_documents", args }));
    expect(text).toContain("Kinh doanh");
    expect(text).toContain("trưởng phòng đó duyệt");
  });

  it("shows the plan until the step is done, then the result", () => {
    const ticket = { action: "create_ticket", args: { equipment: ["laptop"] } };
    expect(stepResult(step(ticket))).toContain("laptop");
    expect(stepResult(step({ ...ticket, status: "done", result: { ticket_id: 7 } }))).toContain(
      "IT-0007",
    );
  });

  it("points at the first step that has not run, only while running", () => {
    const steps = [step({ status: "done" }), step({ id: 2 }), step({ id: 3 })];
    expect(currentStep({ ...workflow({}), steps } as WorkflowDetail)?.id).toBe(2);
    expect(currentStep({ ...workflow({ status: "failed" }), steps } as WorkflowDetail)).toBe(
      undefined,
    );
  });
});

describe("polling", () => {
  it("is fast only while the worker is busy", () => {
    expect(isMoving(workflow({}))).toBe(true);
    expect(isMoving(workflow({ job_status: "failed" }))).toBe(false);
    expect(isMoving(workflow({ status: "draft", job_status: "queued" }))).toBe(true);
    expect(isMoving(workflow({ status: "draft", job_status: "done" }))).toBe(false);
    expect(isMoving(workflow({ status: "waiting", job_status: "done" }))).toBe(false);
    // Waiting for IT to close a ticket can take days.
    expect(isMoving(workflow({ job_status: "done" }))).toBe(false);
  });
});

it("warns about a leaving date that came without an approval", () => {
  const leaving = (status: string, leave_date: string) =>
    isOverdue({ status, data: { leave_date } } as Parameters<typeof isOverdue>[0]);
  expect(leaving("waiting", todayValue())).toBe(true);
  expect(leaving("waiting", "2999-01-01")).toBe(false);
  expect(leaving("running", todayValue())).toBe(false);
});

it("says what was handed over, or that there was nothing", () => {
  const handOver = (result: object) =>
    stepResult(step({ action: "hand_over", args: {}, status: "done", result }));
  expect(handOver({ approvals: 1, approvers: ["Minh"], tickets: 2 })).toBe(
    "Yêu cầu chờ duyệt chuyển cho Minh. 2 yêu cầu hỗ trợ về hàng đợi",
  );
  expect(handOver({ approvals: 0, approvers: [], tickets: 0 })).toContain("Không có việc nào");
});

it("reads one item per line, without blanks and repeats", () => {
  expect(readLines(" laptop \n\nchuột\nlaptop")).toEqual(["laptop", "chuột"]);
});

it("explains in the audit log what a workflow did and why", () => {
  const entry = {
    action: "access.grant",
    target: "a@test.vn",
    detail: { department: "Kinh doanh", via: "WF-0003" },
  } as unknown as AuditEntry;
  expect(describeEntry(entry)).toContain("tài liệu Kinh doanh");
  expect(describeEntry(entry)).toContain("theo WF-0003");
  const skipped = {
    action: "workflow.skip",
    target: "WF-0003",
    detail: { step: "create_account", reason: "Đã có tài khoản" },
  } as unknown as AuditEntry;
  expect(describeEntry(skipped)).toContain("tạo tài khoản");
  expect(describeEntry(skipped)).toContain("Đã có tài khoản");
});
