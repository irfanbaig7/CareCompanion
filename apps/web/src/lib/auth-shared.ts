export const roles = ["patient", "doctor", "staff", "admin"] as const;
export type Role = (typeof roles)[number];

export const roleLabels: Record<Role, string> = {
  patient: "Patient",
  doctor: "Doctor",
  staff: "Staff",
  admin: "Admin",
};

export type UserView = { id: string; email: string; display_name: string; role: Role };

export const authCookies = {
  access: "__Host-cc-access",
  refresh: "__Host-cc-refresh",
  csrf: "__Host-cc-csrf",
};

export function isRole(value: string): value is Role {
  return roles.some((role) => role === value);
}

export function isUserView(value: unknown): value is UserView {
  return (
    typeof value === "object" && value !== null &&
    "id" in value && typeof value.id === "string" &&
    "email" in value && typeof value.email === "string" &&
    "display_name" in value && typeof value.display_name === "string" &&
    "role" in value && typeof value.role === "string" && isRole(value.role)
  );
}

export function dashboardPath(role: Role): `/dashboard/${Role}` {
  return `/dashboard/${role}`;
}
