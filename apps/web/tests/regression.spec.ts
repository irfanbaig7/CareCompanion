import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

import { roleLabels, roles, type Role } from "../src/lib/auth-shared";

const cohort = process.env.DEMO_SEED_COHORT;
const password = process.env.AUTH_E2E_PASSWORD;
const live = process.env.CC_E2E_LIVE_DATA === "1";
const origin = "http://127.0.0.1:3000";
const titles: Record<Role, string[]> = {
  patient: ["Doctor directory", "Appointments", "Care assistant", "Action approvals", "Discharge documents", "Hospital policies", "Billing", "Support tickets", "Notifications", "Patient profile", "Account"],
  doctor: ["Availability", "Appointments", "Patients", "Discharge documents", "Hospital policies", "Doctor directory", "Notifications", "Account"],
  staff: ["Patients", "Doctor directory", "Appointments", "Billing", "Support tickets", "Hospital policies", "Notifications", "Account"],
  admin: ["Hospital settings", "Doctor directory", "Hospital policies", "Monitoring", "Notifications", "Account"],
};

async function signIn(page: Page, role: Role) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`${role}-${cohort}@demo.carecompanion.example.com`);
  await page.getByLabel("Password").fill(`${password}-${role}`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: `${roleLabels[role]} dashboard`, exact: true })).toBeVisible();
}

async function additionalRole(browser: Browser, role: Role) {
  const context = await browser.newContext({ baseURL: origin, timezoneId: "UTC" });
  const page = await context.newPage();
  await signIn(page, role);
  return page;
}

async function mutate(page: Page, endpoint: string, data: object, method = "POST") {
  const challenge = await page.request.get("/api/auth/csrf");
  expect(challenge.ok()).toBe(true);
  return page.request.fetch(endpoint, {
    method,
    data,
    headers: {
      Origin: origin,
      "X-CSRF-Token": (await challenge.json()).csrf_token,
      "Idempotency-Key": crypto.randomUUID(),
    },
  });
}

function card(page: Page, heading: string) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) }).last();
}

const localTime = (time: number) => new Date(time).toISOString().slice(0, 16);

for (const role of roles) {
  test(`${role} can reach every role page on mobile and desktop`, async ({ page }) => {
    test.setTimeout(140000);
    await page.setViewportSize({ width: 360, height: 780 });
    await signIn(page, role);
    for (const title of titles[role]) {
      await page.setViewportSize({ width: 360, height: 780 });
      const menu = page.getByRole("banner").getByRole("button", { name: "Menu", exact: true });
      const navigation = page.getByRole("navigation", { name: "Workspace navigation" }).filter({ visible: true });
      await expect(menu).toBeVisible();
      if (await menu.getAttribute("aria-expanded") !== "true") await menu.click();
      await expect(menu).toHaveAttribute("aria-expanded", "true");
      const navTitle = title === "Action approvals" ? "Approvals" : title === "Discharge documents" ? "Discharge" : title;
      const link = navigation.getByRole("link", { name: navTitle, exact: true });
      await expect(link).toBeVisible();
      await link.click();
      await expect(page.getByRole("heading", { name: title, exact: true }).first()).toBeVisible();
      for (const width of [360, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${role} · ${title} · ${width}px`).toBe(true);
      }
    }
    const denied = await page.request.get("/api/records/admin/metrics");
    expect(denied.status()).toBe(role === "admin" ? 200 : 403);
  });
}

test("patient profile, notifications loading, error recovery and empty state", async ({ page }) => {
  await signIn(page, "patient");
  await page.goto("/dashboard/patient/patients");
  await page.getByLabel("Contact number").fill("+910000000123");
  await page.getByLabel("Date of birth").fill("1995-02-03");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const profile = await (await page.request.get("/api/hospital/patients/me")).json();
  expect(profile).toMatchObject({ contact: "+910000000123", date_of_birth: "1995-02-03" });
  let releaseFailure!: () => void;
  const pending = new Promise<void>((resolve) => { releaseFailure = resolve; });
  const notifications = (url: URL) => url.pathname === "/api/records/notifications";
  await page.route(notifications, async (route) => {
    await pending;
    await route.fulfill({ status: 503, json: { message: "Notifications are temporarily unavailable." } });
  });
  await page.goto("/dashboard/patient/notifications");
  await expect(page.getByText(/loading notifications/i)).toBeVisible();
  releaseFailure();
  await expect(page.getByRole("alert").filter({ hasText: "Notifications are temporarily unavailable." })).toBeVisible();
  await page.unroute(notifications);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText(/no notifications/i)).toBeVisible();
});

test("doctor creates, edits and closes availability", async ({ page }) => {
  test.setTimeout(110000);
  await signIn(page, "doctor");
  await page.goto("/dashboard/doctor/schedule");
  const starts = Date.now() + 7 * 86400000;
  const add = card(page, "Open availability");
  await add.getByLabel("Starts", { exact: true }).fill(localTime(starts));
  await add.getByLabel("Ends", { exact: true }).fill(localTime(starts + 1800000));
  const created = page.waitForResponse((response) => response.url().endsWith("/doctor/slots") && response.request().method() === "POST");
  await add.getByRole("button", { name: "Add slot" }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const slot = await response.json();
  const displayed = await page.evaluate((instant) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(instant)),
    slot.starts_at);
  const item = card(page, "Your schedule").locator("li").filter({ hasText: displayed });
  await item.getByText("Change slot", { exact: true }).click();
  await item.getByLabel("Ends", { exact: true }).fill(localTime(starts + 3600000));
  const edited = page.waitForResponse((result) => result.url().endsWith(`/doctor/slots/${slot.id}`) && result.request().method() === "PATCH");
  await item.getByRole("button", { name: "Update slot" }).click();
  expect((await edited).ok()).toBe(true);
  await expect(item.getByText("Change slot", { exact: true })).toBeVisible();
  if (!await item.getByRole("button", { name: "Close slot" }).isVisible()) await item.getByText("Change slot", { exact: true }).click();
  await item.getByRole("button", { name: "Close slot" }).click();
  await expect(item.getByText("closed", { exact: true })).toBeVisible();
});

test("patient reschedules, marks reminders read and cancels", async ({ page, browser }) => {
  test.setTimeout(140000);
  await signIn(page, "patient");
  const doctor = await additionalRole(browser, "doctor");
  const start = Date.now();
  const slots: { id: string; starts_at: string }[] = [];
  try {
    for (const minutes of [20, 42]) {
      const slot = await mutate(doctor, "/api/hospital/doctor/slots", {
        starts_at: new Date(start + minutes * 60000).toISOString(),
        ends_at: new Date(start + (minutes + 8) * 60000).toISOString(),
      });
      expect(slot.status()).toBe(201);
      slots.push(await slot.json());
    }
  } finally {
    await doctor.context().close();
  }
  const booked = await mutate(page, "/api/hospital/appointments", { slot_id: slots[0].id });
  expect(booked.status()).toBe(201);
  const appointmentId = (await booked.json()).id;
  await page.goto("/dashboard/patient/notifications");
  await page.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(page.getByText("0 unread", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open appointments" }).click();
  const display = (time: string) => page.evaluate((instant) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(instant)),
    time);
  let row = card(page, "Appointment records").locator("li").filter({ hasText: await display(slots[0].starts_at) });
  await row.getByText("Reschedule", { exact: true }).click();
  await row.getByLabel("Available time").selectOption(slots[1].id);
  const rescheduled = page.waitForResponse((response) => response.url().endsWith(`/${appointmentId}/reschedule`) && response.request().method() === "POST");
  await row.getByRole("button", { name: "Confirm reschedule" }).click();
  expect((await rescheduled).ok()).toBe(true);
  await page.goto("/dashboard/patient/notifications");
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByText("0 unread", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open appointments" }).click();
  row = card(page, "Appointment records").locator("li").filter({ hasText: await display(slots[1].starts_at) });
  await row.getByText("Cancel appointment", { exact: true }).click();
  await row.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(row.getByText("cancelled", { exact: true })).toBeVisible();
  await page.goto("/dashboard/patient/notifications");
  await expect(page.getByText("No notifications yet.", { exact: true })).toBeVisible();
});

test("staff registers a patient and issues a paid itemized invoice", async ({ page }) => {
  test.setTimeout(110000);
  await signIn(page, "staff");
  await page.goto("/dashboard/staff/patients");
  const patientName = `00 QA invoice ${cohort}`;
  const form = card(page, "Register a fictional patient");
  await form.getByLabel("Name", { exact: true }).fill(patientName);
  await form.getByLabel("Email").fill(`invoice-${cohort}@auth-tests.example.com`);
  await form.getByLabel("Temporary password").fill(`${password}-invoice`);
  const registered = page.waitForResponse((response) => response.url().endsWith("/api/hospital/patients") && response.request().method() === "POST");
  await form.getByRole("button", { name: "Register patient" }).click();
  const registration = await registered;
  expect(registration.status()).toBe(201);
  const patientId = (await registration.json()).id;
  await page.goto("/dashboard/staff/billing");
  const invoice = card(page, "Create invoice");
  await invoice.getByLabel("Find patient").fill(patientName);
  const patient = invoice.getByRole("combobox", { name: "Patient", exact: true });
  await expect(patient.locator("option")).toHaveCount(2);
  await patient.selectOption(patientId);
  await invoice.getByLabel("Description").fill("Fictional service");
  await invoice.getByLabel("Quantity").fill("2");
  await invoice.getByLabel("Unit amount (INR)").fill("10.25");
  await invoice.getByRole("button", { name: "Add line" }).click();
  await invoice.getByLabel("Description").nth(1).fill("Fictional processing");
  await invoice.getByLabel("Unit amount (INR)").nth(1).fill("0.75");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/hospital/bills") && response.request().method() === "POST");
  await invoice.getByRole("button", { name: "Create invoice", exact: true }).click();
  const created = await saved;
  expect(created.status()).toBe(201);
  const bill = await created.json();
  expect(bill.total).toBe("21.25");
  const item = card(page, "Itemized bills").getByRole("article").filter({ hasText: bill.bill_number });
  await item.getByRole("combobox", { name: "Bill status", exact: true }).selectOption("paid");
  await item.getByRole("button", { name: "Update status" }).click();
  await expect(item.locator("span").filter({ hasText: /^paid$/ }).first()).toBeVisible();
});

test("patient rejects a proposal and follows a confirmed escalation to its ticket", async ({ page }) => {
  test.setTimeout(130000);
  await signIn(page, "patient");
  await page.goto("/dashboard/patient/assistant");
  await page.getByRole("button", { name: "New conversation" }).click();
  const message = page.getByLabel("Message", { exact: true });
  const send = page.getByRole("button", { name: "Send message" });
  await message.fill("Open a support ticket about the fictional front desk.");
  await send.click();
  const proposal = page.getByRole("article", { name: "Support proposal" }).last();
  await proposal.getByRole("button", { name: "Reject proposal" }).click({ timeout: 45000 });
  await expect(proposal.getByText("rejected", { exact: true })).toBeVisible();
  await message.fill("Escalate this fictional invoice question to hospital staff.");
  await send.click();
  await expect(proposal.getByRole("button", { name: "Confirm action" })).toBeVisible({ timeout: 45000 });
  await page.goto("/dashboard/patient/approvals");
  const escalation = page.getByRole("article", { name: "Support proposal" }).filter({ hasText: "Staff escalation" }).last();
  const approved = page.waitForResponse((response) => response.url().endsWith("/approve") && response.request().method() === "POST", { timeout: 45000 });
  await escalation.getByRole("button", { name: "Confirm action" }).click();
  const decision = await approved;
  expect(decision.ok()).toBe(true);
  const ticketId = (await decision.json()).ticket_id;
  await escalation.getByRole("link", { name: "View support ticket", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`ticket=${ticketId}$`));
  await expect(card(page, "Ticket details").getByRole("heading", { name: "Staff escalation" })).toBeVisible();
  expect((await (await page.request.get(`/api/hospital/tickets/${ticketId}`)).json()).priority).toBe("high");
});

test("patient opens a ticket and staff assigns, replies and resolves it", async ({ page, browser }) => {
  test.setTimeout(100000);
  await signIn(page, "patient");
  await page.goto("/dashboard/patient/support");
  const form = card(page, "Open a support ticket");
  await form.getByLabel("Category").selectOption("billing");
  await form.getByLabel("Subject").fill(`Fictional invoice help ${cohort}`);
  await form.getByLabel("Description").fill("Please review the fictional invoice.");
  const created = page.waitForResponse((response) => response.url().endsWith("/api/hospital/tickets") && response.request().method() === "POST", { timeout: 25000 });
  await form.getByRole("button", { name: "Open ticket" }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const ticketId = (await response.json()).id;
  const staff = await additionalRole(browser, "staff");
  try {
    await staff.goto(`/dashboard/staff/support?ticket=${ticketId}`);
    const detail = card(staff, "Ticket details");
    await detail.getByRole("button", { name: "Assign to me" }).click();
    await expect(detail.getByRole("button", { name: "Clear assignment" })).toBeVisible();
    await detail.getByLabel("Reply", { exact: true }).fill(`Fictional resolution ${cohort}`);
    await detail.getByRole("button", { name: "Send reply" }).click();
    await expect(detail.getByText(`Fictional resolution ${cohort}`, { exact: true })).toBeVisible();
    await detail.getByRole("combobox", { name: "Ticket status", exact: true }).selectOption("resolved");
    const saved = staff.waitForResponse((result) => result.url().endsWith(`/tickets/${ticketId}`) && result.request().method() === "PATCH", { timeout: 25000 });
    await detail.getByRole("button", { name: "Update ticket" }).click();
    expect((await (await saved).json()).status).toBe("resolved");
    await expect(detail.locator("span").filter({ hasText: /^resolved$/ }).first()).toBeVisible();
    expect((await (await page.request.get(`/api/hospital/tickets/${ticketId}`)).json()).status).toBe("resolved");
  } finally {
    await staff.context().close();
  }
});

test("admin provisions an account, revokes its session, re-enables it and runs evaluations", async ({ page, browser }) => {
  test.setTimeout(150000);
  await signIn(page, "admin");
  await page.goto("/dashboard/admin/administration");
  const form = card(page, "Provision staff account");
  const name = `00 QA staff ${cohort}`;
  const email = `operator-${cohort}@auth-tests.example.com`;
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Temporary password").fill(`${password}-operator`);
  await form.getByLabel("Role").selectOption("staff");
  await form.getByRole("button", { name: "Create account" }).click();
  const row = card(page, "Operational accounts").locator("li").filter({ hasText: name });
  await expect(row).toBeVisible();

  const staff = await browser.newPage({ baseURL: origin });
  try {
    await staff.goto("/login");
    await staff.getByLabel("Email").fill(email);
    await staff.getByLabel("Password").fill(`${password}-operator`);
    await staff.getByRole("button", { name: "Sign in" }).click();
    await expect(staff).toHaveURL(/\/dashboard\/staff$/);
    await row.getByRole("button", { name: "Disable account" }).click();
    await expect(row.getByText("disabled", { exact: true })).toBeVisible();
    expect((await staff.request.get("/api/auth/me")).status()).toBe(401);
    await row.getByRole("button", { name: "Enable account" }).click();
    await expect(row.getByText("active", { exact: true })).toBeVisible();
    expect((await staff.request.get("/api/auth/me")).status()).toBe(401);
  } finally {
    await staff.context().close();
  }

  await page.goto("/dashboard/admin/monitoring");
  await page.getByLabel("Time window").selectOption("7");
  await page.getByRole("button", { name: "Refresh data" }).click();
  const result = page.waitForResponse((response) => response.url().endsWith("/admin/evaluations/run") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Run evaluations" }).click();
  const evaluation = await (await result).json();
  expect(evaluation.passed).toBe(evaluation.total);
  expect(evaluation.critical_passed).toBe(evaluation.critical_total);
  await page.getByRole("button", { name: "View trace" }).first().click();
  await expect(page.getByRole("heading", { name: "Run trace" })).toBeVisible();
});

function textPdf(text: string) {
  const stream = `BT /F1 12 Tf 36 700 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((value, index) => {
    const start = Buffer.byteLength(body);
    body += `${index + 1} 0 obj\n${value}\nendobj\n`;
    return start;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body);
}

async function directoryDoctor(page: Page) {
  const departments = await (await page.request.get("/api/hospital/departments?limit=50")).json();
  const department = departments.items.find((item: { name: string }) => item.name === `General Medicine ${cohort}`);
  expect(department).toBeTruthy();
  const doctors = await (await page.request.get(`/api/hospital/doctors?department_id=${department.id}`)).json();
  return doctors.items[0].id as string;
}

test("doctor uploads a private PDF, reviews and publishes it to the assigned patient", async ({ page, browser }) => {
  test.skip(!live, "Requires the configured private Supabase test bucket.");
  test.setTimeout(150000);
  await signIn(page, "doctor");
  const staff = await additionalRole(browser, "staff");
  const patient = await additionalRole(browser, "patient");
  try {
    const profile = await (await patient.request.get("/api/hospital/patients/me")).json();
    expect((await mutate(staff, "/api/hospital/admin/care-assignments", {
      patient_id: profile.id, doctor_id: await directoryDoctor(staff), active: true,
    })).ok()).toBe(true);
    await page.goto("/dashboard/doctor/documents");
    await page.getByLabel("Assigned patient").selectOption(profile.id);
    const filename = `fictional-${cohort}.pdf`;
    await page.getByLabel("Discharge PDF").setInputFiles({
      name: filename, mimeType: "application/pdf", buffer: textPdf("Title: Fictional visit record."),
    });
    await page.getByLabel(/confirm this file contains fictional/).check();
    await page.getByRole("button", { name: "Upload PDF" }).click();
    await page.getByRole("link", { name: filename, exact: true }).click();
    await expect(page).toHaveURL(/\?document=[0-9a-f-]{36}$/);
    const id = new URL(page.url()).searchParams.get("document");
    expect(id).toBeTruthy();
    expect((await patient.request.get(`/api/records/documents/${id}/download`)).status()).toBe(404);
    await page.getByRole("button", { name: "Extract draft" }).click();
    await page.getByLabel("Document title").fill("Reviewed fictional visit record");
    await page.getByLabel("Plain-language summary").fill("The fictional visit record was reviewed.");
    await page.getByRole("button", { name: "Save reviewed summary" }).click();
    await page.getByLabel(/reviewed the saved summary against the source/).check();
    await page.getByRole("button", { name: "Publish reviewed document" }).click();
    await expect(page.getByText("Document published to the patient.")).toBeVisible();
    await patient.goto(`/dashboard/patient/documents?document=${id}`);
    await expect(patient.getByText("The fictional visit record was reviewed.", { exact: true })).toBeVisible();
    await expect(patient.getByRole("link", { name: "Download PDF" })).toBeVisible();
    expect((await staff.request.get(`/api/records/documents/${id}/download`)).status()).toBe(403);
    await patient.goto("/dashboard/patient/assistant");
    await patient.getByRole("button", { name: "New conversation" }).click();
    await patient.getByLabel("Message", { exact: true }).fill("Show my discharge document and the hospital visiting hours.");
    await patient.getByRole("button", { name: "Send message" }).click();
    const sources = patient.getByRole("list", { name: "Sources" });
    await expect(sources.getByRole("link", { name: /Reviewed fictional visit record/ })).toBeVisible({ timeout: 45000 });
    await expect(sources.getByRole("link", { name: /Visiting hours/i })).toBeVisible();
  } finally {
    await staff.context().close();
    await patient.context().close();
  }
});

test("admin policy replacement changes the patient's cited result", async ({ page, browser }) => {
  test.skip(!live, "Requires the configured Free-tier Gemini embedding key.");
  test.setTimeout(205000);
  await signIn(page, "admin");
  await page.goto("/dashboard/admin/policies");
  const title = `Fictional lantern policy ${cohort}`;
  const section = card(page, "Upload a policy");
  let current: Locator | undefined;
  for (const [version, colour] of [["1", "copper"], ["2", "violet"]]) {
    await section.getByLabel("Policy title").fill(title);
    await section.getByLabel("Version", { exact: true }).fill(version);
    await section.getByLabel("Policy file").setInputFiles({
      name: "lantern.txt", mimeType: "text/plain",
      buffer: Buffer.from(`For the fictional lantern policy ${cohort}, the lantern code is ${colour}.`),
    });
    await section.getByRole("button", { name: "Upload policy" }).click();
    current = card(page, "Policy library").locator("li").filter({ hasText: title }).filter({ hasText: `Version ${version}` });
    await current.getByRole("button", { name: "Index policy" }).click();
    await expect(async () => {
      await page.getByRole("button", { name: "Refresh policies" }).click();
      await expect(current!.getByRole("button", { name: "Publish", exact: true })).toBeVisible({ timeout: 2200 });
    }).toPass({ timeout: 40000, intervals: [1800, 3000] });
    await current.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(current.getByText("published", { exact: true })).toBeVisible();
  }
  const library = card(page, "Policy library");
  await expect(library.locator("li").filter({ hasText: title }).filter({ hasText: "Version 1" })
    .getByText("archived", { exact: true })).toBeVisible();
  const patient = await additionalRole(browser, "patient");
  try {
    await patient.goto("/dashboard/patient/assistant");
    await patient.getByRole("button", { name: "New conversation" }).click();
    await patient.getByLabel("Message", { exact: true }).fill(`What is the lantern code in policy ${cohort}?`);
    await patient.getByRole("button", { name: "Send message" }).click();
    const source = patient.getByRole("link", { name: new RegExp(title) }).first();
    await expect(source).toBeVisible({ timeout: 45000 });
    await source.click();
    await expect(patient.getByText(/the lantern code is violet/i)).toBeVisible();
  } finally {
    await patient.context().close();
  }
  await current!.getByRole("button", { name: "Archive" }).click();
  await expect(current!.getByText("archived", { exact: true })).toBeVisible();
});
