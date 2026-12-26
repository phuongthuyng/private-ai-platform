import {
  Building2,
  Cpu,
  FileText,
  History,
  LayoutDashboard,
  type LucideIcon,
  MessageSquare,
  Server,
  Users,
  Waypoints,
} from "lucide-react";
import type { Role } from "./types";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  group?: string;
  managers?: boolean;
}

export const MAIN: NavItem[] = [
  { href: "/", label: "Trò chuyện", icon: MessageSquare },
  { href: "/documents", label: "Tài liệu", icon: FileText },
];

const ADMIN: NavItem[] = [
  { href: "/admin", label: "Tổng quan", icon: LayoutDashboard },
  { href: "/admin/users", label: "Người dùng", icon: Users, group: "Tổ chức", managers: true },
  { href: "/admin/departments", label: "Phòng ban", icon: Building2, group: "Tổ chức" },
  { href: "/admin/models", label: "Model & Gateway", icon: Waypoints, group: "AI" },
  { href: "/admin/sources", label: "Nguồn tài liệu", icon: Server, group: "AI" },
  { href: "/admin/usage", label: "Mức sử dụng", icon: Cpu, group: "Vận hành", managers: true },
  { href: "/admin/audit", label: "Nhật ký", icon: History, group: "Vận hành" },
];

/** Hides what the API would refuse anyway. The API is what enforces it. */
export function adminPages(role: Role): NavItem[] {
  if (role === "admin") return ADMIN;
  return role === "dept_manager" ? ADMIN.filter((item) => item.managers) : [];
}
