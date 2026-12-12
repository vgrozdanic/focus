// The start screen: the inbox as a wide list while nothing is open, grouped by what is asked of you.
import { expect, type Page, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { pollPrs, resetBackend, shot, watchErrors } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  noErrors = watchErrors(page, [/404/]);
  await page.goto("/");
  await expect(home(page).first()).toBeVisible();
});
test.afterEach(() => noErrors());

const main = (page: Page) => page.getByRole("main");
const home = (page: Page) => main(page).locator("[data-inbox-row]");
const row = (page: Page, title: RegExp) => main(page).locator("[data-inbox-row]", { hasText: title });
const section = (page: Page, name: string) => main(page).getByRole("region", { name });
const fixture = (name: string) => JSON.parse(readFileSync(`e2e/fixtures/${name}.json`, "utf8"));

test("lists the inbox in sections, with why each item is there", async ({ page }) => {
  await expect(home(page)).toHaveCount(7);
  await expect(section(page, "Review requested").locator("[data-inbox-row]", { hasText: /Add archive retention/ })).toBeVisible();
  await expect(section(page, "Your pull requests").locator("[data-inbox-row]", { hasText: /organization kill switch/ })).toBeVisible();
  await expect(row(page, /organization kill switch/).locator('[data-reason="approved"]')).toHaveText("Approved by reviewer-b");
  await expect(main(page).locator("footer")).toContainText("e mark as read");
  await shot(page, "home");
});

test("clicking a row opens it", async ({ page }) => {
  await row(page, /Prefer response field/).locator("button").first().click();
  await expect(page).toHaveURL(/42/);
  await expect(page.getByRole("heading", { name: /Prefer response field/ })).toBeVisible();
});

test("the keyboard moves, opens and marks as read", async ({ page }) => {
  await expect(home(page).first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(home(page).nth(1)).toHaveAttribute("aria-selected", "true");
  const second = (await home(page).nth(1).getAttribute("data-inbox-row"))!;
  await shot(page, "cursor-on-second");
  await page.keyboard.press("e");
  await expect(main(page).locator(`[data-inbox-row="${second}"]`)).toHaveCount(0);
  await expect(home(page)).toHaveCount(6);
  await page.keyboard.press("k");
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/\/$/);
});

test("Mark as read with the mouse hides the row", async ({ page }) => {
  const target = row(page, /Drop an unused index/);
  await target.hover();
  await shot(page, "row-hover");
  await target.getByRole("button", { name: /^Mark as read/ }).click();
  await expect(target).toHaveCount(0);
  await expect(page).toHaveURL(/\/$|#?$/);
});

test("the repository filter narrows the list", async ({ page }) => {
  const repos = page.getByRole("navigation", { name: "Repositories" });
  const total = await home(page).count();
  const tab = repos.getByRole("button").nth(1);
  const [name, n] = (await tab.innerText()).split(/\s+/);
  await tab.click();
  await expect(home(page)).toHaveCount(Number(n));
  await expect(tab).toHaveAttribute("aria-current", "true");
  for (const r of await home(page).all()) await expect(r).toContainText(`/${name}#`);
  await shot(page, "filtered");
  await repos.getByRole("button", { name: /^All/ }).click();
  await expect(home(page)).toHaveCount(total);
});

test("an empty inbox says all caught up", async ({ page }) => {
  const groups = fixture("prs").groups.filter((g: { key: string }) => g.key !== "@me");
  await pollPrs({ groups, involved: [], mine: [], issues: [], mentionedPrs: [] });
  await row(page, /Prefer response field/).locator("button").first().click();
  await expect(page.getByText("Reading order")).toBeVisible();
  await expect(page.getByRole("button", { name: "Inbox" }).locator("[data-count]")).toHaveCount(0);
  await page.goto("/");
  await expect(main(page).getByRole("heading", { name: "All caught up" })).toBeVisible();
  await shot(page, "empty");
});

test("the palette goes back to the overview from a PR", async ({ page }) => {
  await row(page, /Prefer response field/).locator("button").first().click();
  await expect(page.getByRole("heading", { name: /Prefer response field/ })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder(/Go to a pull request/).fill("overview");
  await page.getByRole("option", { name: /Inbox overview/ }).click();
  await expect(home(page).first()).toBeVisible();
});

test("the overview replaces the sidebar inbox and refreshes from its footer", async ({ page }) => {
  await expect(page.getByRole("complementary", { name: "Pull requests" })).toHaveCount(0);
  await expect(main(page).locator("footer")).toContainText("Updated just now · every minute");
  const next = fixture("prs");
  next.groups[0].prs.unshift({ ...next.groups[0].prs[0], key: "acme/widgets#999999", number: 999999, title: "feat: Freshly requested PR" });
  await pollPrs({ groups: next.groups });
  await main(page).getByRole("button", { name: "Refresh review requests" }).click();
  await expect(row(page, /Freshly requested PR/)).toBeVisible();
  // Other lists still open in the sidebar beside the overview.
  await page.getByRole("navigation", { name: "Navigation" }).getByRole("button", { name: "All pull requests" }).click();
  await expect(page.getByRole("complementary", { name: "Pull requests" })).toBeVisible();
  await shot(page, "all-prs-beside-overview");
});
