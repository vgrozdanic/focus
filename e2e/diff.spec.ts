// Diff rendering: expanding the context around hunks, the full-file toggle, layouts, and the Files tab.
import { expect, test } from "@playwright/test";
import { askBox, lineNumber, openPr, received, resetBackend, shot, watchErrors } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  noErrors = watchErrors(page);
  await openPr(page);
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(lineNumber(page, 268)).toBeVisible();
});
test.afterEach(() => noErrors());

const rows = (page: import("@playwright/test").Page) => page.locator("[data-column-number]").count();

test("expanding a separator reveals the real lines around the hunk", async ({ page }) => {
  const before = await rows(page);
  await expect(page.getByText(/\d+ unmodified lines/).first()).toBeVisible();
  await page.locator("[data-separator-first] [data-expand-down]").first().click();
  await expect.poll(() => rows(page)).toBe(before + 20);
  // Lines 245–264 are now shown, and they are the file's real lines.
  await expect(page.locator('[data-column-number="250"]').first()).toBeVisible();
  await expect(page.getByText("// implementation context line 250")).toBeVisible();
  await shot(page, "expanded-context");
});

test("selected lines from expanded context are quoted exactly", async ({ page }) => {
  await page.locator("[data-separator-first] [data-expand-down]").first().click();
  await page.locator('[data-column-number="250"]').first().click();
  await page.locator('[data-column-number="251"]').first().click({ modifiers: ["Shift"] });
  await askBox(page).fill("what does this return?");
  await askBox(page).press("Enter");
  await expect(page.getByRole("status")).toContainText("Sent");
  const sent = (await received()).at(-1)!;
  expect(sent).toContain('start="250" end="251"');
  expect(sent).toContain("// implementation context line 250\n// implementation context line 251");
});

test("the full file toggle shows every line and back", async ({ page }) => {
  const before = await rows(page);
  await page.getByRole("button", { name: "full file" }).click();
  await expect.poll(() => rows(page)).toBeGreaterThan(300);
  await shot(page, "full-file");
  await page.getByRole("button", { name: "full file" }).click();
  await expect.poll(() => rows(page)).toBe(before);
});

test("split layout and the Files tab", async ({ page }) => {
  await page.getByRole("button", { name: "split" }).click();
  await expect(page.locator('[data-column-number="268"][data-line-type="change-deletion"]').first()).toBeVisible();
  await shot(page, "split-layout");
  await page.getByRole("button", { name: /^Files 2/ }).click();
  const main = page.getByRole("main");
  await expect(main.getByRole("region", { name: "tests/messages/normalize.test.ts" })).toBeVisible();
  await expect(main.getByRole("region", { name: "src/messages/normalize.ts" })).toBeVisible();
  await shot(page, "all-files-split");
});
