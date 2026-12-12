// The guided review: triggering it, the running state, the overview, and stepping through.
import { expect, type Page, test } from "@playwright/test";
import { holdAgent, lineNumber, openPr, resetBackend, shot, watchErrors } from "./helpers.ts";
import { showAllPrs } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  noErrors = watchErrors(page);
});
test.afterEach(() => noErrors());

test("prepare a guided review: running, then the overview", async ({ page }) => {
  await resetBackend({ guide: "none" });
  await openPr(page);
  await shot(page, "no-guide-yet");
  await page.getByRole("button", { name: "Prepare guided review" }).click();
  await expect(page.getByText("Preparing the guided review…")).toBeVisible();
  await expect(page.getByRole("main").getByText("read_file")).toBeVisible();
  await shot(page, "running");
  await expect(page.getByText("Reading order")).toBeVisible({ timeout: 5000 });
  await shot(page, "overview");
});

test("stop a running guide", async ({ page }) => {
  await resetBackend({ guide: "none" });
  await openPr(page);
  await holdAgent(true);
  await page.getByRole("button", { name: "Prepare guided review" }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText("Last attempt failed: Stopped.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await shot(page, "stopped");
});

test("overview: risk, reading order, concerns; a concern opens its step", async ({ page }) => {
  await resetBackend();
  await openPr(page);
  await expect(page.getByText("low risk")).toBeVisible();
  await expect(page.getByText("Concerns (2)")).toBeVisible();
  await expect(page.getByText("1 file", { exact: true }).first()).toBeVisible();
  await page.getByText("tests/messages/normalize.test.ts:73").click();
  await expect(page.getByText("Step 2 of 2")).toBeVisible();
});

test("step through with buttons, pills and arrow keys", async ({ page }) => {
  await resetBackend();
  await openPr(page);
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.getByText("Step 1 of 2")).toBeVisible();
  await expect(lineNumber(page, 268)).toBeVisible();
  await shot(page, "step-1");

  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Step 2 of 2")).toBeVisible();
  await shot(page, "step-2");

  await page.getByRole("button", { name: "Previous" }).click();
  await expect(page.getByText("Step 1 of 2")).toBeVisible();

  await page.getByRole("button", { name: "2. Check the tests cover both field names" }).click();
  await expect(page.getByText("Step 2 of 2")).toBeVisible();

  await page.locator("body").press("ArrowLeft");
  await expect(page.getByText("Step 1 of 2")).toBeVisible();
  await page.locator("body").press("ArrowLeft");
  await expect(page.getByText("Reading order")).toBeVisible();
});

test("checklist ticks persist across reloads", async ({ page }) => {
  await resetBackend();
  await openPr(page);
  await page.getByRole("button", { name: "Start reading" }).click();
  const box = page.getByRole("checkbox").first();
  await box.click();
  await expect(box).toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.getByRole("checkbox").first()).toBeChecked();
});

test("a failed guide offers a retry", async ({ page }) => {
  await resetBackend({ guide: "failed" });
  await openPr(page);
  await expect(page.getByText(/Last attempt failed/)).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Reading order")).toBeVisible({ timeout: 5000 });
});

// Whether a guide was already run: labelled in the sidebar, the tab and the overview, and never lost by a rerun.
const badge = (page: Page) =>
  page.getByRole("complementary", { name: "Pull requests" }).getByRole("button", { name: /Prefer response field/ }).locator("[data-guide-badge]");

test("the sidebar labels PRs that already have a guide", async ({ page }) => {
  await resetBackend({ guide: "none" });
  await openPr(page);
  await showAllPrs(page);
  await expect(badge(page)).toHaveCount(0);

  await resetBackend({ guide: "ready" });
  await page.reload();
  await expect(badge(page)).toHaveText("Guide");
  await badge(page).hover();
  await expect(page.getByRole("tooltip")).toHaveText(/^Guided review ready, written 1m ago$/);
  await expect(page.getByRole("button", { name: "Guide ready" })).toBeVisible(); // the tab's check
  await expect(page.getByText(/Guide written 1m ago for commit bbbbbbb \(latest\)/)).toBeVisible();
  await shot(page, "badge-ready");
});

test("a guide written before new commits is labelled outdated", async ({ page }) => {
  await resetBackend({ guide: "stale" });
  await openPr(page);
  await showAllPrs(page);
  await expect(badge(page)).toHaveText("Guide · outdated");
  await badge(page).hover();
  await expect(page.getByRole("tooltip")).toHaveText("Guided review is outdated: new commits since it was written 2d ago");
  await expect(page.getByText("New commits were pushed after this guide was written.")).toBeVisible();
  await expect(page.getByText(/Guide written 2d ago for commit 0123456 \(outdated\)/)).toBeVisible();
  await shot(page, "badge-outdated");
});

test("a failed rerun keeps the previous guide", async ({ page }) => {
  await resetBackend({ guide: "ready" });
  await openPr(page);
  await showAllPrs(page);
  await holdAgent(true);
  await page.getByRole("button", { name: "Regenerate guide" }).click();
  await expect(page.getByText("Preparing the guided review…")).toBeVisible();
  await expect(page.getByText(/The previous guide \(written 1m ago\) is kept until the new one is ready/)).toBeVisible();
  await expect(badge(page)).toHaveText("Updating");
  await expect(page.getByRole("main").getByText("submit_guided_review")).toHaveCount(0); // the old run's tools are not listed
  await shot(page, "rerun-running");

  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Regenerating failed: Stopped. Showing the previous guide.");
  await expect(page.getByText("Reading order")).toBeVisible();
  await expect(badge(page)).toHaveText("Guide");
  await shot(page, "rerun-failed-keeps-guide");

  await holdAgent(false);
  await page.getByRole("alert").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("alert")).toBeHidden({ timeout: 5000 });
  await expect(page.getByText("Reading order")).toBeVisible();
});
