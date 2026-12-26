export type Role = "admin" | "dept_manager" | "user";

export interface Me {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  department: string;
  department_id: number;
  readable_departments: string[];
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

export type Purpose = "chat" | "documents";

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

export interface Health {
  status: "ok" | "degraded";
  checks: Record<string, string>;
}
