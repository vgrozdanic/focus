// The Files tab: file tree, Viewed marks and progress, keyboard navigation; plus ⌘K and the shortcut sheet.
import { expect, type Page, test } from "@playwright/test";
import { IMPL, openPr, resetBackend, shot, watchErrors } from "./helpers.ts";

const TEST_FILE = "tests/messages/normalize.test.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  // ⌘K opens a PR that is not in the fixtures: its page 404s on purpose.
  noErrors = watchErrors(page, [/404/]);
  await openPr(page);
});
test.afterEach(() => noErrors());

const tree = (page: Page) => page.getByRole("navigation", { name: "Changed files" });
const file = (page: Page, path: string) => page.getByRole("region", { name: path });

test("the file tree tracks viewed files; viewed files fold away", async ({ page }) => {
  await page.getByRole("button", { name: /^Files 2/ }).click();
  await expect(tree(page).locator("[data-progress]")).toHaveText("0 of 2 viewed");
  await expect(tree(page).getByRole("button", { name: /normalize\.ts/ }).first()).toContainText("2"); // two open threads
  await shot(page, "files");

  await file(page, IMPL).getByRole("checkbox", { name: "Viewed" }).check();
  await expect(tree(page).locator("[data-progress]")).toHaveText("1 of 2 viewed");
  await expect(file(page, IMPL).locator("[data-column-number]")).toHaveCount(0); // folded
  await file(page, IMPL).getByRole("button", { name: `Expand ${IMPL}` }).click();
  await expect(file(page, IMPL).locator("[data-column-number]").first()).toBeVisible();

  // Kept across reloads.
  await page.reload();
  await page.getByRole("button", { name: /^Files 2/ }).click();
  await expect(tree(page).locator("[data-progress]")).toHaveText("1 of 2 viewed");
  await shot(page, "files-one-viewed");
});

test("j / k move between files, v marks viewed and moves on", async ({ page }) => {
  await page.getByRole("button", { name: /^Files 2/ }).click();
  const current = () => tree(page).locator('[aria-current="true"]');
  await expect(current()).toContainText("normalize.ts");
  await page.keyboard.press("j");
  await expect(current()).toContainText("normalize.test.ts");
  await page.keyboard.press("k");
  await expect(current()).not.toContainText(".test");
  await page.keyboard.press("v");
  await expect(tree(page).locator("[data-progress]")).toHaveText("1 of 2 viewed");
  await expect(current()).toContainText("normalize.test.ts");
  await page.keyboard.press("v");
  await expect(tree(page).locator("[data-progress]")).toHaveText("2 of 2 viewed");
});

test("Viewed works in guide steps too, and clicking a tree entry scrolls to it", async ({ page }) => {
  await page.getByRole("button", { name: "Start reading" }).click();
  await file(page, IMPL).getByRole("checkbox", { name: "Viewed" }).check();
  await page.getByRole("button", { name: /^Files 2/ }).click();
  await expect(tree(page).locator("[data-progress]")).toHaveText("1 of 2 viewed");
  await tree(page).getByRole("button", { name: /normalize\.test/ }).click();
  await expect(file(page, TEST_FILE)).toBeInViewport();
});

test("⌘K finds a PR by title and opens it; commands work too", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Go to" });
  await palette.getByRole("textbox").fill("archive retention");
  await expect(palette.getByRole("option")).toHaveCount(1);
  await shot(page, "palette");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/10$/);
  await expect(palette).toBeHidden();

  await page.keyboard.press("ControlOrMeta+k");
  await palette.getByRole("textbox").fill("settings");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});

test("? shows the keyboard shortcuts", async ({ page }) => {
  await page.locator("body").press("?");
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(sheet).toContainText("Mark the file viewed and go to the next one");
  await shot(page, "shortcuts");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});
