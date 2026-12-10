import { expect, test, type Page } from "@playwright/test";

const cohort = process.env.DEMO_SEED_COHORT;
const password = process.env.AUTH_E2E_PASSWORD;
if (!cohort || !password) throw new Error("Run the cloud workspace workflow with a seeded cohort.");

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`patient-${cohort}@demo.carecompanion.example.com`);
  await page.getByLabel("Password").fill(`${password}-patient`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Patient dashboard" })).toBeVisible({ timeout: 15000 });
}

test("mobile navigation finds real availability and books a hospital slot", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByRole("banner").getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("navigation", { name: "Workspace navigation" }).filter({ visible: true }).getByRole("link", { name: "Doctor directory" }).click();
  await expect(page.getByRole("heading", { name: "Doctor directory" })).toBeVisible();
  await expect(page.getByLabel("Filter by department").locator("option", { hasText: `General Medicine ${cohort}` })).toHaveCount(1);
  await page.getByLabel("Filter by department").selectOption({ label: `General Medicine ${cohort}` });
  await page.getByText("View and book availability", { exact: true }).click();
  await expect(page.getByLabel("Available time").locator("option")).not.toHaveCount(1);
  await page.getByLabel("Available time").selectOption({ index: 1 });
  const booked = page.waitForResponse((response) => response.url().endsWith("/api/hospital/appointments") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Book appointment", exact: true }).click();
  expect((await booked).status()).toBe(201);
  await page.goto("/dashboard/patient/appointments");
  await expect(page.getByText("confirmed", { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("the visible fixture assistant requires confirmation before booking", async ({ page }) => {
  await login(page);
  const departments = await (await page.request.get("/api/hospital/departments?limit=50")).json();
  const department = departments.items.find((item: { name: string }) => item.name === `General Medicine ${cohort}`);
  expect(department).toBeTruthy();
  const doctors = await (await page.request.get(`/api/hospital/doctors?department_id=${department.id}`)).json();
  const slots = await (await page.request.get(`/api/hospital/doctors/${doctors.items[0].id}/slots`)).json();
  const slotId = slots.items[0].id;
  const before = await (await page.request.get("/api/hospital/appointments")).json();
  await page.goto("/dashboard/patient/assistant");
  await page.getByRole("button", { name: "New conversation" }).click();
  await page.getByLabel("Message", { exact: true }).fill(`fixture tool propose_booking {"slot_id":"${slotId}"}`);
  await page.getByRole("button", { name: "Send message" }).click();
  const proposal = page.locator('article[aria-label="Appointment proposal"]');
  await expect(proposal.getByRole("button", { name: "Confirm action" })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("Deterministic test fixture", { exact: true })).toBeVisible();
  expect((await (await page.request.get("/api/hospital/appointments")).json()).total).toBe(before.total);
  await proposal.getByRole("button", { name: "Confirm action" }).click();
  await expect(proposal.getByRole("link", { name: "View appointment record" })).toBeVisible();
  const after = await (await page.request.get("/api/hospital/appointments")).json();
  expect(after.total).toBe(before.total + 1);
});
