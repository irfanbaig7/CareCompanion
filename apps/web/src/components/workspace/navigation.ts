import { Activity, Bell, BookOpen, Building2, CalendarDays, CircleUserRound, ClipboardCheck, Clock3, FileText, LayoutDashboard, LifeBuoy, MessagesSquare, Receipt, Stethoscope, UsersRound } from "lucide-react";

import { dashboardPath, type Role } from "../../lib/auth-shared";

export const sections = {
  overview: { title: "Overview", icon: LayoutDashboard },
  patients: { title: "Patients", icon: UsersRound },
  doctors: { title: "Doctor directory", icon: Stethoscope },
  appointments: { title: "Appointments", icon: CalendarDays },
  schedule: { title: "Availability", icon: Clock3 },
  billing: { title: "Billing", icon: Receipt },
  support: { title: "Support tickets", icon: LifeBuoy },
  administration: { title: "Hospital settings", icon: Building2 },
  assistant: { title: "Care assistant", icon: MessagesSquare },
  approvals: { title: "Action approvals", icon: ClipboardCheck },
  policies: { title: "Hospital policies", icon: BookOpen },
  documents: { title: "Discharge documents", icon: FileText },
  notifications: { title: "Notifications", icon: Bell },
  monitoring: { title: "Monitoring", icon: Activity },
  account: { title: "Account", icon: CircleUserRound },
};

export type Section = keyof typeof sections;

const navigation: Record<Role, Section[]> = {
  patient: ["overview", "doctors", "appointments", "assistant", "approvals", "documents", "policies", "billing", "support", "notifications", "patients", "account"],
  doctor: ["overview", "schedule", "appointments", "patients", "documents", "policies", "doctors", "notifications", "account"],
  staff: ["overview", "patients", "doctors", "appointments", "billing", "support", "policies", "notifications", "account"],
  admin: ["overview", "administration", "doctors", "policies", "monitoring", "notifications", "account"],
};

export function linksFor(role: Role) {
  return navigation[role].map((section) => ({
    section,
    icon: sections[section].icon,
    title: section === "patients" && role === "patient" ? "Patient profile" : sections[section].title,
    navTitle: section === "approvals" ? "Approvals" : section === "documents" ? "Discharge" :
      section === "patients" && role === "patient" ? "Patient profile" : sections[section].title,
    href: section === "overview" ? dashboardPath(role) : `${dashboardPath(role)}/${section}`,
  }));
}
