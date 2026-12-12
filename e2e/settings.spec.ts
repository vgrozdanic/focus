// Settings: which groups reach the inbox, automatic guided reviews for those groups, and the nav rail that leads there.
import { expect, type Page, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { holdAgent, pollPrs, resetBackend, showAllPrs, shot, watchErrors } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  noErrors = watchErrors(page, [/404/]);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});
test.afterEach(() => noErrors());

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Pull requests" });
const badge = (page: Page, title: RegExp) => sidebar(page).getByRole("button", { name: title }).locator("[data-guide-badge]");
const inboxSwitch = (page: Page, name: string) => page.getByRole("switch", { name: `Show in inbox: ${name}` });
const autoBox = (page: Page) => page.getByLabel(/Prepare a guided review for each new request/);
const rule = (page: Page, key: string) => page.locator(`[data-rule="${key}"]`);
const groups = () => JSON.parse(readFileSync("e2e/fixtures/prs.json", "utf8")).groups;

test("settings list your personal requests and every team; only personal requests are on, automatic guides off", async ({ page }) => {
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(inboxSwitch(page, "Requested from you personally")).toHaveAttribute("aria-checked", "true");
  for (const name of ["runtime", "backend", "reviewers"]) await expect(inboxSwitch(page, name)).toHaveAttribute("aria-checked", "false");
  await expect(autoBox(page)).not.toBeChecked();
  // One list of groups: no second set of switches for automatic guides.
  await expect(page.getByRole("switch")).toHaveCount(4);
  await expect(rule(page, "acme/runtime")).toContainText("5 open PRs");
  await expect(rule(page, "acme/reviewers")).toContainText("0 open PRs");
  await shot(page, "settings");
});

test("with automatic guides on, a new PR in an inbox group gets a guide right away; older ones do not", async ({ page }) => {
  await expect(rule(page, "@me")).not.toContainText("Guides on since");
  await autoBox(page).click();
  await expect(autoBox(page)).toBeChecked();
  await expect(rule(page, "@me")).toContainText("new requests get one as soon as they arrive");
  await expect(rule(page, "acme/runtime")).not.toContainText("Guides on since"); // not an inbox group
  await shot(page, "auto-on");

  const next = groups();
  next[0].prs.unshift({ ...next[0].prs[0], key: "acme/widgets#999999", number: 999999, title: "feat: Brand new request" });
  // A new request to a team that is not an inbox group gets no guide.
  const tracing = next.find((g: { key: string }) => g.key === "acme/runtime");
  tracing.prs.unshift({ ...tracing.prs[0], key: "acme/widgets#999998", number: 999998, title: "feat: New request to another team" });
  await pollPrs({ groups: next });
  await showAllPrs(page);
  await expect(badge(page, /Brand new request/)).toHaveText("Preparing");
  await expect(badge(page, /New request to another team/)).toHaveCount(0);
  await expect(badge(page, /Add archive retention/)).toHaveCount(0); // was there before the rule
  await shot(page, "auto-guide-running");
  await expect(badge(page, /Brand new request/)).toHaveText("Guide", { timeout: 5000 });

  // The finished guide lands in the inbox.
  await page.getByRole("button", { name: "Inbox" }).click();
  await expect(page.getByRole("main").locator("[data-inbox-row]", { hasText: /Brand new request/ }).locator('[data-reason="guide"]')).toBeVisible();
  await shot(page, "auto-guide-in-inbox");
});

test("running a rule for existing PRs queues them, at most N at a time, and shows progress live", async ({ page }) => {
  await page.getByLabel("Guides at once").selectOption("2");
  await autoBox(page).click();
  await inboxSwitch(page, "runtime").click();
  // The scripted PR already has a guide: 4 of the 5 are left.
  await holdAgent(true); // keep them preparing long enough to look at
  await rule(page, "acme/runtime").getByRole("button", { name: "Also run for 4 existing PRs" }).click();
  const progress = rule(page, "acme/runtime").locator("[data-progress]");
  await expect(progress).toContainText("2 preparing");
  await expect(progress).toContainText("2 queued");
  await expect(rule(page, "acme/runtime").getByRole("button", { name: /Also run for/ })).toHaveCount(0);

  // The nav bar shows guides in progress from anywhere in the app.
  const activity = page.getByRole("button", { name: "Guides in progress" });
  await expect(activity.locator("[data-count]")).toHaveText("4");
  await activity.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Preparing 2 guides · 2 queued");
  await shot(page, "backfill-progress");

  await activity.click();
  await expect(page.getByRole("heading", { name: "All pull requests" })).toBeVisible();
  await expect(sidebar(page).locator("[data-guide-badge]", { hasText: "Preparing" })).toHaveCount(2);
  await expect(sidebar(page).locator("[data-guide-badge]", { hasText: "Queued" })).toHaveCount(2);
  await shot(page, "backfill-queued");

  await holdAgent(false);
  await expect(sidebar(page).locator("[data-guide-badge]", { hasText: /^Guide$/ })).toHaveCount(5, { timeout: 8000 });
  await expect(activity).toHaveCount(0);
});

test("settings persist, and the Settings button toggles back to the PR", async ({ page }) => {
  await inboxSwitch(page, "reviewers").click();
  await autoBox(page).check();
  await page.getByLabel("Skip draft PRs").uncheck();
  await page.reload();
  await expect(inboxSwitch(page, "reviewers")).toHaveAttribute("aria-checked", "true");
  await expect(autoBox(page)).toBeChecked();
  await expect(page.getByLabel("Skip draft PRs")).not.toBeChecked();

  await page.goto("/#/acme/widgets/42");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page).toHaveURL(/42$/);
  await expect(page.getByRole("heading", { name: /Prefer response field/ })).toBeVisible();
});
