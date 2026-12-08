import { expect, test } from "@playwright/test";

import { authCookies, dashboardPath, roleLabels, roles } from "../src/lib/auth-shared";

const cohort = process.env.DEMO_SEED_COHORT;
const password = process.env.AUTH_E2E_PASSWORD;
if (!cohort || !password) throw new Error("Run the cloud auth browser workflow with a seeded cohort.");

test("public registration creates a patient, renews the session, and signs out", async ({ page, context }) => {
  await page.goto("/dashboard/admin");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("link", { name: "Register" }).click();
  await page.getByLabel("Name").fill("Demo Browser Patient");
  await page.getByLabel("Email").fill(`browser-${cohort}@auth-tests.example.com`);
  await page.getByLabel("Password").fill(`${password}-registration`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/patient$/);
  await expect(page.getByRole("heading", { name: "Patient dashboard" })).toBeVisible();

  const before = (await context.cookies()).find(({ name }) => name === authCookies.refresh);
  expect(before).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
  await context.clearCookies({ name: authCookies.access });
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Patient dashboard" })).toBeVisible();
  const after = (await context.cookies()).find(({ name }) => name === authCookies.refresh);
  expect(after?.value).toBeTruthy();
  expect(after?.value === before?.value).toBe(false);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/dashboard/patient");
  await expect(page).toHaveURL(/\/login$/);
});

for (const role of roles) {
  test(`${role} signs in and is redirected away from another role’s dashboard`, async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(`${role}-${cohort}@demo.carecompanion.example.com`);
    if (role === "patient") {
      await page.getByLabel("Password").fill("intentionally-wrong");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
    }
    await page.getByLabel("Password").fill(`${password}-${role}`);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: `${roleLabels[role]} dashboard` })).toBeVisible();
    await page.goto(dashboardPath(role === "patient" ? "admin" : "patient"));
    await expect(page).toHaveURL(new RegExp(`${dashboardPath(role)}$`));
  });
}
