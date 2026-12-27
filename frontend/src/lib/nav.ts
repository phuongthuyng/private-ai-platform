import {
  Activity,
  Building2,
  ClipboardCheck,
  Cpu,
  FileSpreadsheet,
  FileText,
  History,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  LifeBuoy,
  type LucideIcon,
  MessageSquare,
  ReceiptText,
  Server,
  Siren,
  UserMinus,
  UserPlus,
  Users,
  Waypoints,
} from "lucide-react";
import type { App, Role } from "./types";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  group?: string;
  managers?: boolean;
  app?: App;
}

const MAIN: NavItem[] = [
  { href: "/", label: "Trò chuyện", icon: MessageSquare },
  { href: "/documents", label: "Tài liệu", icon: FileText },
  { href: "/apps", label: "Ứng dụng", icon: LayoutGrid },
  { href: "/support", label: "Hỗ trợ IT", icon: LifeBuoy },
  { href: "/support/queue", label: "Yêu cầu hỗ trợ", icon: Inbox, app: "helpdesk" },
  { href: "/invoices", label: "Hóa đơn", icon: ReceiptText, app: "invoices" },
  { href: "/sheets", label: "Phân tích bảng tính", icon: FileSpreadsheet, app: "sheets" },
  { href: "/onboarding", label: "Nhân viên mới", icon: UserPlus, app: "onboarding" },
  { href: "/offboarding", label: "Nhân viên nghỉ việc", icon: UserMinus, app: "onboarding" },
  { href: "/approvals", label: "Phê duyệt", icon: ClipboardCheck, managers: true },
];

const ADMIN: NavItem[] = [
  { href: "/admin", label: "Tổng quan", icon: LayoutDashboard },
  { href: "/admin/users", label: "Người dùng", icon: Users, group: "Tổ chức", managers: true },
  { href: "/admin/departments", label: "Phòng ban", icon: Building2, group: "Tổ chức" },
  { href: "/admin/models", label: "Model & Gateway", icon: Waypoints, group: "AI" },
  { href: "/admin/sources", label: "Nguồn tài liệu", icon: Server, group: "AI" },
  { href: "/admin/monitoring", label: "Giám sát", icon: Activity, group: "Vận hành" },
  { href: "/admin/incidents", label: "Sự cố", icon: Siren, group: "Vận hành" },
  { href: "/admin/usage", label: "Mức sử dụng", icon: Cpu, group: "Vận hành", managers: true },
  { href: "/admin/audit", label: "Nhật ký", icon: History, group: "Vận hành" },
];

export const mainPages = (apps: App[], role: Role) =>
  MAIN.filter(
    ({ app, managers }) => (!app || apps.includes(app)) && (!managers || role !== "user"),
  );

/** The item whose address is the closest to the page's own. */
export function activeHref(items: NavItem[], pathname: string): string | undefined {
  return items
    .map(({ href }) => href)
    .filter((href) => pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];
}

/** Hides what the API would refuse anyway. The API is what enforces it. */
export function adminPages(role: Role): NavItem[] {
  if (role === "admin") return ADMIN;
  return role === "dept_manager" ? ADMIN.filter((item) => item.managers) : [];
}
