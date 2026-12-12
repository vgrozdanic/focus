import { expect, test } from "@playwright/test";
import { holdAgent, openPr, resetBackend, shot } from "./helpers.ts";

const opus = "claude-code/claude-opus-5-5";
const codex = "codex/gpt-6-astra";
const pi = "pi/openai-codex/gpt-6-sol";

test("default applies to new conversations, PR choice stays pinned", async ({ page }) => {
  await resetBackend({ guide: "none" });
  await page.goto("/#/settings");
  const picker = page.getByRole("combobox", { name: "Default model" });
  await expect(picker).toHaveValue(opus);
  await picker.click();
  await picker.selectOption(codex);
  await expect(picker).toHaveValue(codex);
  await shot(page, "default");
  await openPr(page);
  const model = page.getByRole("combobox", { name: "PR model" });
  await expect(model).toHaveValue(codex);
  await model.click();
  await model.selectOption(pi);
  await expect(model).toHaveValue(pi);
  await shot(page, "override");
  await page.getByRole("button", { name: "Prepare guided review" }).click();
  await expect(model).toBeDisabled();
  await shot(page, "preparing");
  await expect(page.getByText("Reading order")).toBeVisible();
  await page.reload();
  await expect(model).toHaveValue(pi);
});

test("changing default preserves existing history; switching PR requires consent and idle agent", async ({ page }) => {
  await resetBackend();
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/#/settings");
  const picker = page.getByRole("combobox", { name: "Default model" });
  await picker.click();
  await picker.selectOption(codex);
  await expect(picker).toHaveValue(codex);
  await openPr(page);
  const model = page.getByRole("combobox", { name: "PR model" });
  await expect(model).toHaveValue(opus);
  page.once("dialog", (dialog) => dialog.dismiss());
  await model.click();
  await model.selectOption(codex);
  await expect(model).toHaveValue(opus);
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("conversation history");
    await dialog.accept();
  });
  await model.click();
  await model.selectOption(codex);
  await expect(model).toHaveValue(codex);
  await expect(page.getByText("Reading order")).toBeVisible();
  await shot(page, "switched");
  await holdAgent(true);
  await expect(model).toBeDisabled();
  await holdAgent(false);
  await expect(model).toBeEnabled();
});
