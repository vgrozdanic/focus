// Issues assigned to you or mentioning you, and PRs that mention you: in the inbox, their own lists, and the issue page.
import { expect, type Page, test } from "@playwright/test";
import { pollPrs, resetBackend, showAllPrs, shot, watchErrors, writes } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  // Issues other than the recorded one 404 when opened, on purpose.
  noErrors = watchErrors(page, [/404/]);
  await page.goto("/");
  await expect(page.locator("[data-inbox-row]").first()).toBeVisible();
});
test.afterEach(() => noErrors());

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Pull requests" });
// The overview on the start page, the sidebar once something is open or another list is picked.
const item = (page: Page, title: RegExp) => page.locator("[data-inbox-row],[data-pr]", { hasText: title });

const ASSIGNED = /Migration error/;
const MENTIONED_ISSUE = /Project transfer/;
const MENTIONED_PR = /Keep the assignee when merging groups/;
const OLD = /Add reviews to backend/;

test("the inbox shows new assignments and mentions, with why", async ({ page }) => {
  await expect(item(page, ASSIGNED).locator('[data-reason="assigned"]')).toHaveText("Assigned to you");
  await expect(item(page, ASSIGNED).locator('[data-reason="comments"]')).toHaveText("New from bob");
  // The mention on the assigned issue is 20 days old: outside the window, so not news.
  await expect(item(page, ASSIGNED).locator('[data-reason="mentioned"]')).toHaveCount(0);
  await expect(item(page, MENTIONED_ISSUE).locator('[data-reason="mentioned"]')).toHaveText("Mentioned by carol");
  await expect(item(page, MENTIONED_PR).locator('[data-reason="mentioned"]')).toHaveText("Mentioned by reviewer-c");
  // An issue assigned 400 days ago stays out of the inbox.
  await expect(item(page, OLD)).toHaveCount(0);
  await shot(page, "inbox-with-issues");
});

test("the Issues list: assigned first, then mentioned", async ({ page }) => {
  await page.getByRole("navigation", { name: "Navigation" }).getByRole("button", { name: "Issues" }).click();
  await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();
  const headings = sidebar(page).locator("section > h2");
  await expect(headings).toHaveText(["Assigned to you 2", "Mentioned you 1"]);
  await expect(sidebar(page).locator("[data-pr]", { hasText: OLD })).toBeVisible(); // in the list, just not in the inbox
  await shot(page, "issues");
});

test("opening an issue shows it, marks it seen, and a comment posts to it", async ({ page }) => {
  await item(page, ASSIGNED).locator("button").first().click();
  await expect(page).toHaveURL(/#\/acme\/server\/issues\/77$/);
  await expect(page.getByRole("heading", { name: /Migration error/ })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Chat" })).toHaveCount(0); // no assistant for issues
  await expect(item(page, ASSIGNED)).toHaveCount(0); // seen: out of the inbox

  const box = page.getByPlaceholder("Leave a comment on the issue…");
  await box.fill("Looking into it this week.");
  await box.press("ControlOrMeta+Enter");
  await expect(page.getByRole("region", { name: "Conversation" }).locator("li").last()).toContainText("Looking into it this week.");
  expect((await writes()).at(-1)).toMatchObject({ kind: "issue-comment", body: "Looking into it this week.", number: "77" });
  await shot(page, "issue");
});

test("a PR that mentions you is listed under All PRs, and a fresh mention brings it back after Mark as read", async ({ page }) => {
  await page.getByRole("button", { name: /^Mark as read: .*Keep the assignee/ }).click();
  await expect(item(page, MENTIONED_PR)).toHaveCount(0);
  await pollPrs({
    mentionedPrs: [{ ...JSON.parse(JSON.stringify(await (await fetch("http://127.0.0.1:4850/api/prs")).json())).mentionedPrs[0], mentioned: { by: "reviewer-d", at: new Date(Date.now() + 60_000).toISOString() } }],
  });
  await expect(item(page, MENTIONED_PR).locator('[data-reason="mentioned"]')).toHaveText("Mentioned by reviewer-d");

  await showAllPrs(page);
  await expect(sidebar(page).getByRole("button", { name: /Mentioned you/ })).toBeVisible();
  await expect(sidebar(page).locator("[data-pr]", { hasText: MENTIONED_PR })).toBeVisible();
});

test("⌘K finds issues too", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog", { name: "Go to" }).getByRole("textbox").fill("acme/auth");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/acme\/auth\/issues\/88$/);
});
