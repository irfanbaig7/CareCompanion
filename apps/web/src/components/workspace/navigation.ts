import { Activity, Building2, CalendarDays, CircleUserRound, Clock3, LayoutDashboard, LifeBuoy, MessagesSquare, Receipt, Stethoscope, UsersRound } from "lucide-react";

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
  account: { title: "Account", icon: CircleUserRound },
};

export type Section = keyof typeof sections;

const navigation: Record<Role, Section[]> = {
  patient: ["overview", "doctors", "appointments", "assistant", "billing", "support", "patients", "account"],
  doctor: ["overview", "schedule", "appointments", "patients", "doctors", "account"],
  staff: ["overview", "patients", "doctors", "appointments", "billing", "support", "account"],
  admin: ["overview", "administration", "doctors", "account"],
};

export const workspaceIcon = Activity;

export function linksFor(role: Role) {
  return navigation[role].map((section) => ({
    section,
    icon: sections[section].icon,
    title: section === "patients" && role === "patient" ? "Patient profile" : sections[section].title,
    href: section === "overview" ? dashboardPath(role) : `${dashboardPath(role)}/${section}`,
  }));
}
