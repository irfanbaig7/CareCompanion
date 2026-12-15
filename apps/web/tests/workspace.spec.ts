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
  const departments = await (await page.request.get("/api/hospital/departments?limit=50")).json();
  const department = departments.items.find((item: { name: string }) => item.name === `General Medicine ${cohort}`);
  expect(department).toBeTruthy();
  const filter = page.getByLabel("Filter by department");
  await expect(filter.locator(`option[value="${department.id}"]`)).toHaveCount(1);
  await filter.selectOption(department.id);
  await expect(page.getByRole("status").filter({ hasText: "1 doctor" })).toBeVisible();
  await page.getByText("View and book availability", { exact: true }).click();
  await expect(page.getByLabel("Available time").locator("option")).not.toHaveCount(1);
  await page.getByLabel("Available time").selectOption({ index: 1 });
  const booked = page.waitForResponse((response) => response.url().endsWith("/api/hospital/appointments") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Book appointment", exact: true }).click();
  expect((await booked).status()).toBe(201);
  await page.goto("/dashboard/patient/appointments");
  await expect(page.getByRole("region", { name: "Upcoming appointments" }).getByText("confirmed", { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("care assistant drafts prompts, sends from the keyboard, and keeps threads switchable", async ({ page }) => {
  test.setTimeout(140000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.goto("/dashboard/patient/assistant");

  const threads = page.getByRole("region", { name: "Conversations", exact: true });
  const chat = page.getByRole("region", { name: "Chat", exact: true });
  const composer = chat.getByRole("textbox", { name: "Message", exact: true });
  await chat.getByRole("button", { name: "Check visiting hours", exact: true }).click();
  await expect(composer).toHaveValue("What are the hospital visiting hours?");
  await expect(composer).toBeFocused();
  await composer.press("End");
  await composer.press("Shift+Enter");
  await expect(composer).toHaveValue("What are the hospital visiting hours?\n");

  const feed = chat.getByRole("region", { name: "Message feed", exact: true });
  const bubble = feed.getByText("helooo", { exact: true });
  const indicator = feed.getByRole("status").filter({ hasText: "Care assistant is replying" });
  let releaseSend!: () => void;
  let releaseReply!: () => void;
  const sendGate = new Promise<void>((resolve) => { releaseSend = resolve; });
  const replyGate = new Promise<void>((resolve) => { releaseReply = resolve; });
  await page.route("**/api/assistant/conversations/*/runs", async (route) => {
    await sendGate;
    await route.continue();
  });
  await page.route("**/api/assistant/runs/*/events", async (route) => {
    await replyGate;
    await route.continue();
  });
  try {
    await composer.fill("helooo");
    await expect(chat.getByRole("button", { name: "Send message" })).toBeEnabled();
    const sent = page.waitForResponse((response) => response.url().endsWith("/runs") && response.request().method() === "POST");
    await composer.press("Enter");
    await expect(bubble).toBeVisible();
    await expect(composer).toHaveValue("");
    await expect(indicator).toHaveCount(0);

    releaseSend();
    expect((await sent).status()).toBe(202);
    await expect(bubble).toHaveCount(1);
    await expect(indicator).toBeVisible();

    const nextDraft = "I would also like to see the full directory.";
    await composer.fill(nextDraft);
    await expect(indicator).toHaveCount(0);
    await expect(feed.getByText(nextDraft, { exact: true })).toHaveCount(0);
    await expect(chat.getByRole("button", { name: "Stop reply" })).toBeVisible();
    releaseReply();
    await expect(feed.getByRole("list", { name: "Conversation messages" }).locator(":scope > li")).toHaveCount(2);
    await expect(composer).toHaveValue(nextDraft);
    await composer.clear();
    await expect(indicator).toHaveCount(0);
    await expect(feed.getByText("You", { exact: true })).toHaveCount(0);
  } finally {
    releaseSend();
    releaseReply();
  }

  const saved = threads.getByRole("button", { name: "helooo", exact: true });
  await expect(saved).toBeEnabled();
  await saved.click();
  await expect(bubble).toBeVisible();

  const historyReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && /^\/api\/assistant\/conversations\/[^/]+(?:\/messages)?$/.test(path)) {
      historyReads.push(path);
    }
  });
  await threads.getByRole("button", { name: "New conversation", exact: true }).click();
  await expect(chat.getByRole("heading", { name: "How can I help?" })).toBeVisible();
  await expect(bubble).toHaveCount(0);
  await chat.getByRole("button", { name: "Delete conversation", exact: true }).click();
  await chat.getByRole("button", { name: "Keep conversation", exact: true }).click();
  await expect(composer).toBeVisible();
  await chat.getByRole("button", { name: "Delete conversation", exact: true }).click();
  await chat.getByRole("button", { name: "Confirm deletion", exact: true }).click();
  await expect(composer).toHaveCount(0);
  await saved.click();
  await expect(bubble).toBeVisible();
  await expect(feed.getByRole("status").filter({ hasText: "Loading messages" })).toHaveCount(0);
  expect(historyReads).toEqual([]);
  await chat.getByRole("button", { name: "Delete conversation", exact: true }).click();
  await chat.getByRole("button", { name: "Confirm deletion", exact: true }).click();
  await expect(saved).toHaveCount(0);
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
