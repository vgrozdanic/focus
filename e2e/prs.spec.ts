// The PR list: the server refetches it every minuteutes and pushes changes; the page never reloads to see them.
import { expect, type Page, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { pollPrs, resetBackend, showAllPrs, shot, watchErrors } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  noErrors = watchErrors(page);
  await page.goto("/");
  await showAllPrs(page);
  await expect(sidebar(page).getByText("Requested from you")).toBeVisible();
});
test.afterEach(() => noErrors());

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Pull requests" });
const groups = () => JSON.parse(readFileSync("e2e/fixtures/prs.json", "utf8")).groups;

test("shows when the list was fetched and how often it refreshes", async ({ page }) => {
  await expect(sidebar(page).getByText("Updated just now · every minute")).toBeVisible();
  await sidebar(page).getByText("Updated just now · every minute").hover();
  await expect(page.getByRole("tooltip")).toContainText("next refresh");
  await shot(page, "fetched-at");
});

test("a background poll that finds a new PR shows it without a reload", async ({ page }) => {
  const next = groups();
  next[0].prs.unshift({ ...next[0].prs[0], key: "acme/widgets#999999", number: 999999, title: "feat: Freshly requested PR" });
  await pollPrs({ groups: next });
  await expect(sidebar(page).getByText("feat: Freshly requested PR")).toBeVisible();
  await expect(sidebar(page).getByRole("button", { name: /Requested from you\s*2/ })).toBeVisible();
  await shot(page, "new-pr-pushed");

  // And a PR that is no longer requested goes away.
  await pollPrs({ groups: groups() });
  await expect(sidebar(page).getByText("feat: Freshly requested PR")).toBeHidden();
});

test("an unchanged poll only moves the fetched time", async ({ page }) => {
  await pollPrs({ fetchedAt: new Date(Date.now() - 3 * 60_000).toISOString() });
  await expect(sidebar(page).getByText("Updated 3m ago · every minute")).toBeVisible();
  await expect(sidebar(page).getByText("Requested from you")).toBeVisible();
});

test("a failed poll keeps the last list and says so; the refresh button recovers", async ({ page }) => {
  await pollPrs({ error: "gh: HTTP 502" });
  await expect(sidebar(page).getByRole("alert")).toHaveText("Couldn't refresh, showing the last list: gh: HTTP 502");
  await expect(sidebar(page).getByText("feat(storage): Add archive retention setting")).toBeVisible();
  await shot(page, "poll-failed");

  await sidebar(page).getByRole("button", { name: "Refresh review requests" }).click();
  await expect(sidebar(page).getByRole("alert")).toBeHidden();
  await expect(sidebar(page).getByText("Updated just now · every minute")).toBeVisible();
});
