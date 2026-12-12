// The main screens in light mode (every other spec runs dark), for a visual check of both palettes.
import { expect, test } from "@playwright/test";
import { openPr, resetBackend, shot, watchErrors } from "./helpers.ts";

test.use({ colorScheme: "light" });

test("light mode: inbox, guide, files", async ({ page }) => {
  await resetBackend();
  const noErrors = watchErrors(page);
  await page.goto("/");
  await expect(page.locator("[data-inbox-row]").first()).toBeVisible();
  await shot(page, "light-home");
  await openPr(page);
  await shot(page, "light-overview");
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.getByText("Step 1 of 2")).toBeVisible();
  await shot(page, "light-step");
  await page.getByRole("button", { name: /^Files 2/ }).click();
  await expect(page.getByRole("navigation", { name: "Changed files" })).toBeVisible();
  await shot(page, "light-files");
  noErrors();
});

test("the command palette switches the theme, which sticks across reloads", async ({ page }) => {
  await resetBackend();
  const noErrors = watchErrors(page);
  await openPr(page);
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await bg();
  const palette = async (query: string, option: RegExp) => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByPlaceholder(/Go to a pull request/).fill(query);
    await shot(page, `palette-${query}`);
    await page.getByRole("option", { name: option }).click();
  };

  await palette("theme", /Switch to dark mode/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await bg()).not.toBe(light);
  await shot(page, "picked-dark");
  await page.reload();
  await expect(page.getByRole("heading", { name: /Prefer response field/ })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await palette("theme", /Match system theme/);
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
  expect(await bg()).toBe(light); // this test runs with a light system theme
  noErrors();
});
