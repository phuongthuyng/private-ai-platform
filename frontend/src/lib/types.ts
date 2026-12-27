export type Role = "admin" | "dept_manager" | "user";
export type App = "hr" | "helpdesk" | "invoices" | "sheets" | "onboarding";
export type Assistant = "hr" | "it";

export interface Me {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  department: string;
  department_id: number;
  readable_departments: string[];
  /** Other departments' documents this person may read for a limited time. */
  document_grants: { department: string; expires_at: string }[];
  apps: App[];
  hr_documents: number;
  must_change_password: boolean;
  chat_model: string;
  document_model: string;
  max_upload_mb: number;
  conversation_days: number;
}

export interface Conversation {
  id: number;
  title: string;
  updated_at: string;
}

export interface Source {
  index: number;
  document_id: number;
  chunk_id: number;
  name: string;
  version: number;
  location: string;
  score: number;
  /** null once the document was removed, replaced or is no longer readable. */
  excerpt: string | null;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
  model?: string;
  sources?: Source[];
  cited?: number[];
  found?: boolean;
  unverified_numbers?: string[];
  truncated?: boolean;
  completion_tokens?: number;
  duration_ms?: number;
  error?: string;
}

export type ChatEvent = Partial<
  Pick<
    Message,
    | "sources"
    | "cited"
    | "found"
    | "unverified_numbers"
    | "truncated"
    | "completion_tokens"
    | "error"
  >
> & { token?: string; status?: "queued"; done?: true };

export type Confidentiality = "public" | "internal" | "confidential" | "secret";

export interface Doc {
  id: number;
  name: string;
  department_id: number;
  department: string;
  company_wide: boolean;
  confidentiality: Confidentiality;
  source_id: number | null;
  source: string | null;
  version: number;
  size: number;
  status: "queued" | "processing" | "indexed" | "failed";
  error: string | null;
  updated_at: string;
  uploaded_by: string | null;
  readable: boolean;
  chunks: number;
}

export interface Passage {
  id: number;
  location: string;
  content: string;
}

export interface Session {
  id: number;
  created_at: string;
  last_seen_at: string;
  ip: string | null;
  user_agent: string;
  current: boolean;
}

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  department_id: number;
  department: string;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
}

export interface Department {
  id: number;
  name: string;
  monthly_token_quota: number | null;
  daily_requests_per_user: number | null;
  active_users: number;
  readable_departments: number[];
  apps: App[];
}

export interface FolderSource {
  id: number;
  path: string;
  department_id: number;
  department: string;
  company_wide: boolean;
  confidentiality: Confidentiality;
  sync_requested: boolean;
  last_sync_at: string | null;
  last_error: string | null;
  documents: number;
  pending: number;
  failed: number;
}

export interface Usage {
  departments: (Pick<
    Department,
    "id" | "name" | "monthly_token_quota" | "daily_requests_per_user"
  > & { requests: number; tokens: number })[];
  purposes: { purpose: string; requests: number; tokens: number }[];
}

export interface Day {
  day: string;
  questions: number;
  active_users: number;
  about_documents: number;
  not_found: number;
  average_ms: number | null;
}

export type Purpose =
  | "chat"
  | "documents"
  | "helpdesk"
  | "invoices"
  | "sheets"
  | "automation"
  | "incidents";

export interface Models {
  routes: Record<Purpose, string>;
  free_vram: number;
  free_ram: number;
  models: {
    name: string;
    installed: boolean;
    loaded: boolean;
    size: number;
    required: number;
    verdict: "fast" | "slow" | "insufficient";
  }[];
}

export interface AuditEntry {
  id: number;
  at: string;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  target: string | null;
  outcome: "ok" | "denied";
  ip: string | null;
  detail: Record<string, unknown>;
}

type JobStatus = "queued" | "processing" | "done" | "failed";

export interface Service {
  name: string;
  up: boolean;
  version: string | null;
  started_at: string | null;
}

/** Percentages are null until Prometheus has something to compute them from. */
export type Monitoring =
  | { enabled: false }
  | {
      enabled: true;
      services: Service[];
      cpu: { percent: number | null; cores: number | null };
      memory: { percent: number | null; total: number | null };
      disk: { percent: number | null; total: number | null };
    };

export interface LogLine {
  at: string;
  service: string;
  level: string;
  text: string;
}

export interface Incident {
  id: number;
  alert: string;
  severity: "critical" | "warning";
  title: string;
  target: string;
  status: "open" | "resolved" | "closed";
  started_at: string;
  resolved_at: string | null;
  summary: string | null;
  conclusion: string | null;
  closed_by_name: string | null;
  closed_at: string | null;
  job_status: JobStatus;
  job_error: string | null;
}

export interface IncidentDetail extends Incident {
  /** Null until the worker has looked. */
  evidence: {
    measures: { name: string; before: number | null; during: number }[];
    logs: LogLine[];
    lines_read: number;
  } | null;
  steps: string[];
}

export type Category =
  | "access"
  | "account"
  | "network"
  | "hardware"
  | "software"
  | "printer"
  | "other";
export type Priority = "high" | "medium" | "low";

export interface Ticket {
  id: number;
  title: string;
  description: string;
  device: string | null;
  category: Category | null;
  priority: Priority | null;
  status: "new" | "in_progress" | "done";
  requester_id: number;
  requester: string;
  department: string;
  assignee_id: number | null;
  assignee: string | null;
  created_at: string;
  due_at: string;
  closed_at: string | null;
  /** The fields below are only sent to the helpdesk. */
  ai?: {
    category?: Category;
    priority?: Priority;
    reason?: string;
    draft?: string;
    sources?: { document_id: number; chunk_id: number; name: string; location: string }[];
    unverified_numbers?: string[];
    /** Department whose documents the ticket asks to read. */
    access_department_id?: number;
  };
  job_status?: JobStatus;
  job_error?: string | null;
}

export interface TicketDetail extends Ticket {
  similar: number | null;
  messages: {
    id: number;
    content: string;
    internal: boolean;
    created_at: string;
    author_id: number;
    author: string;
  }[];
}

export interface InvoiceValues {
  supplier: string | null;
  tax_code: string | null;
  number: string | null;
  invoice_date: string | null;
  subtotal: number | null;
  vat: number | null;
  total: number | null;
  purchase_order: string | null;
}

export interface Invoice extends InvoiceValues {
  id: number;
  name: string;
  size: number;
  pages: number;
  state: "reading" | "failed" | "missing" | "review" | "approved" | "returned";
  problems: string[];
  /** Fields whose value is printed on the invoice. */
  found: (keyof InvoiceValues)[];
  duplicate_of: number | null;
  return_reason: string | null;
  uploaded_by_name: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  created_at: string;
  job_error: string | null;
  text?: string;
}

export interface SheetFile {
  id: number;
  name: string;
  size: number;
  sheet: string;
  sheet_count: number;
  saved: boolean;
  created_at: string;
  job_status: JobStatus;
  job_error: string | null;
  row_count: number;
  month: string | null;
  has_report: boolean;
}

export interface Column {
  index: number;
  name: string;
  type: "amount" | "date" | "category" | "text" | "empty";
  example: string;
  distinct: number;
  bad_count: number;
  bad_rows: number[];
}

export interface ReportOptions {
  amount: number;
  group: number;
  date: number | null;
  description: number | null;
  month: string | null;
}

export interface ReportRow {
  row: number;
  description: string;
  date: string;
  group: string;
  amount: number;
  times?: number;
}

export interface Finding {
  id: number;
  text: string;
  group?: string;
  row?: number;
}

export interface Report {
  options: ReportOptions;
  amount_name: string;
  group_name: string;
  previous_month: string | null;
  counted: number;
  skipped: { row: number; reason: string; value: string; description: string }[];
  total: number;
  previous_total: number | null;
  change_percent: number | null;
  groups: {
    name: string;
    amount: number;
    rows: number;
    share: number | null;
    previous: number | null;
    change: number | null;
    change_percent: number | null;
  }[];
  top: ReportRow[];
  unusual: ReportRow[];
  facts: Finding[];
}

export interface SheetDetail extends SheetFile {
  columns: Column[];
  suggested: { [K in "amount" | "group" | "date" | "description"]: number | null };
  months: string[];
  report: Report | null;
  /** null until the model was asked. Its text is null when no sentence held up. */
  summary: { text: string | null } | null;
}

export interface NewEmployee {
  full_name: string;
  position: string;
  department_id: number;
  start_date: string;
  contract: string;
  note: string;
  email: string;
  equipment: string[];
  documents: number[];
  /** What the model read in the note. Missing until it did. */
  proposed?: { equipment: string[]; documents: number[] };
}

export interface AccessRequest {
  user_id: number;
  person: string;
  department_id: number;
  department: string;
  days: number;
  reason: string;
}

export interface Leaving {
  user_id: number;
  person: string;
  email: string;
  leave_date: string;
  reason: string;
  equipment: string[];
}

type WorkflowKind =
  | { kind: "onboarding"; data: NewEmployee }
  | { kind: "offboarding"; data: Leaving }
  | { kind: "access"; data: AccessRequest };

export type Workflow = WorkflowKind & {
  id: number;
  status:
    | "draft"
    | "waiting"
    | "rejected"
    | "scheduled"
    | "running"
    | "failed"
    | "done"
    | "stopped";
  version: number;
  department_id: number;
  department: string;
  ticket_id: number | null;
  created_by_name: string;
  created_at: string;
  submitted_by_name: string | null;
  submitted_at: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  note: string | null;
  finished_at: string | null;
  job_status: JobStatus;
  job_error: string | null;
  step_count: number;
  steps_finished: number;
  can_decide: boolean;
  can_manage: boolean;
};

type StepKind =
  | { action: "create_account"; args: { email: string } }
  | {
      action: "request_documents";
      args: { department_id: number; department: string; days: number };
    }
  | { action: "create_ticket"; args: { equipment: string[] } }
  | { action: "draft_welcome"; args: object }
  | { action: "grant_documents"; args: Omit<AccessRequest, "reason"> }
  | { action: "answer_ticket"; args: { ticket_id: number } }
  | { action: "lock_account"; args: { email: string } }
  | { action: "return_equipment"; args: { equipment: string[] } }
  | { action: "revoke_access" | "hand_over" | "confirm_return"; args: object };

export type WorkflowStep = StepKind & {
  id: number;
  status: "pending" | "done" | "failed" | "skipped";
  attempts: number;
  error: string | null;
  result: {
    email?: string;
    workflow_id?: number;
    ticket_id?: number;
    expires_at?: string;
    text?: string;
    departments?: string[];
    approvers?: string[];
    tickets?: number;
  };
  skip_reason: string | null;
  finished_at: string | null;
  /** Status of the request that this step sent to another department. */
  request_status?: Workflow["status"] | null;
};

export type WorkflowDetail = Workflow & {
  steps: WorkflowStep[];
  approvers: string[];
  access: {
    person_department: string;
    documents: Partial<Record<Confidentiality, number>>;
    expires_at: string | null;
  } | null;
  /** What someone who leaves still holds. */
  leaver: {
    role: Role;
    approvals: number;
    tickets: number;
    documents: string[];
  } | null;
};

export interface Grant {
  id: number;
  person: string;
  person_department: string;
  department: string;
  granted_by: string;
  created_at: string;
  expires_at: string;
}

export interface Health {
  status: "ok" | "degraded";
  checks: Record<string, string>;
}
