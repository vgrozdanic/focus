// GitHub reviews and comments: approvals in the header, threads on their lines, the rest under the description.
import { expect, type Page, test } from "@playwright/test";
import { IMPL, lineNumber, openPr, resetBackend, shot, watchErrors } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  noErrors = watchErrors(page);
});
test.afterEach(() => noErrors());

const status = (page: Page) => page.getByLabel("Review status");
const conversation = (page: Page) => page.getByRole("region", { name: "Conversation" });
const thread = (page: Page, id: string) => page.locator(`[data-thread="${id}"]`);

test("header shows approvals, change requests, pending reviewers and the comment count", async ({ page }) => {
  await resetBackend();
  await openPr(page);
  await expect(status(page).getByText("Approved")).toBeVisible();
  await expect(status(page).getByText("Changes requested")).toBeVisible();
  await expect(status(page).getByText("1 waiting")).toBeVisible();
  await expect(status(page).getByText("3 open")).toBeVisible();

  await status(page).getByText("Approved").hover();
  await expect(page.getByRole("tooltip")).toContainText("Approved by octocat");
  await status(page).getByText("1 waiting").hover();
  await expect(page.getByRole("tooltip")).toHaveText("Still requested: runtime");
  await shot(page, "header");
});

test("the comment count opens the overview at the conversation", async ({ page }) => {
  await resetBackend();
  await openPr(page);
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.getByText("Step 1 of 2")).toBeVisible();
  await status(page).getByRole("button", { name: /open/ }).click();
  await expect(page.getByText("Reading order")).toBeVisible();
  await expect(conversation(page)).toBeInViewport();
});

test("conversation sits below the description, in time order, with outdated threads after it", async ({ page }) => {
  await resetBackend();
  await openPr(page);
  const items = conversation(page).locator("ol > li");
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toContainText("issue-linker");
  await expect(items.nth(1)).toContainText("reviewer-c");
  await expect(items.nth(1).locator("code").first()).toHaveText("tool_result"); // markdown rendered, not raw
  await expect(items.nth(2)).toContainText("octocatapproved");
  await expect(items.nth(3)).toContainText("reviewer-brequested changes");
  await expect(items.nth(3)).toContainText("The fallback order should match the parser contract");
  // The description comes first.
  const description = await page.getByText("Description", { exact: true }).boundingBox();
  const convo = await conversation(page).boundingBox();
  expect(description!.y).toBeLessThan(convo!.y);
  // The outdated thread cannot sit on a line, so it is listed here; the others are counted.
  await expect(conversation(page).getByText("Not on the current diff (1)")).toBeVisible();
  await expect(thread(page, "t4")).toContainText(`${IMPL} L120`);
  await expect(thread(page, "t4")).toContainText("Outdated");
  await expect(conversation(page).getByText("3 more threads sit on the diff")).toBeVisible();
  await conversation(page).scrollIntoViewIfNeeded();
  await shot(page, "conversation");
});

test("the same conversation shows before a guide exists", async ({ page }) => {
  await resetBackend({ guide: "none" });
  await openPr(page);
  await expect(page.getByRole("button", { name: "Prepare guided review" })).toBeVisible();
  await expect(conversation(page).locator("ol > li")).toHaveCount(4);
});

test("inline threads sit on their lines in the guide's steps, on both sides of the diff", async ({ page }) => {
  await resetBackend();
  await openPr(page);
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(lineNumber(page, 268)).toBeVisible();
  await expect(thread(page, "t1")).toContainText("L271–272");
  await expect(thread(page, "t1")).toContainText("Shouldn't response win over result here?");
  await expect(thread(page, "t1")).toContainText("Good point, swapping the order.");
  await expect(thread(page, "t3")).toContainText("L268 (old)");
  // The thread is right under its line: L272's row is just above the card.
  const row = await page.locator('[data-column-number="272"]').first().boundingBox();
  const card = await thread(page, "t1").boundingBox();
  expect(card!.y - (row!.y + row!.height)).toBeLessThan(10);
  await thread(page, "t1").scrollIntoViewIfNeeded();
  await shot(page, "inline-threads");
});

test("resolved threads start collapsed and open on click", async ({ page }) => {
  await resetBackend();
  await openPr(page);
  await page.getByRole("button", { name: /^Files 2/ }).click();
  const resolved = thread(page, "t2");
  await expect(resolved).toContainText("Resolved");
  await expect(resolved).toContainText("octocat: nit: name this test after the field");
  await expect(resolved.getByRole("link", { name: "Open on GitHub" })).toHaveCount(0);
  await resolved.getByRole("button").first().click();
  await expect(resolved.getByRole("link", { name: "Open on GitHub" })).toBeVisible();
  await resolved.scrollIntoViewIfNeeded();
  await shot(page, "resolved-expanded");
  await resolved.getByRole("button").first().click();
  await expect(resolved.getByRole("link", { name: "Open on GitHub" })).toHaveCount(0);
});
