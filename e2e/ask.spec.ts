// Asking the agent about selected diff lines (Plannotator-style). Every control is clicked with the mouse.
import { expect, test } from "@playwright/test";
import { askBox, holdAgent, IMPL, lineNumber, openPr, received, resetBackend, shot, watchErrors } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  noErrors = watchErrors(page);
  await openPr(page);
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(lineNumber(page, 268)).toBeVisible();
});
test.afterEach(() => noErrors());

const chat = (page: import("@playwright/test").Page) => page.getByRole("complementary", { name: "Chat" });

test("the gutter + opens the ask box on that line", async ({ page }) => {
  await lineNumber(page, 268).hover();
  const plus = page.locator("[data-utility-button]").first();
  await expect(plus).toBeVisible();
  await plus.click();
  await expect(askBox(page)).toBeVisible();
  await expect(askBox(page)).toBeFocused();
  await expect(page.getByRole("tab", { name: "Ask", exact: true, selected: true })).toBeVisible();
  await expect(page.getByText("L268", { exact: true })).toBeVisible();
  await shot(page, "gutter-plus-opens-box");
});

test("click and shift-click select a range", async ({ page }) => {
  await lineNumber(page, 273).click();
  await lineNumber(page, 275).click({ modifiers: ["Shift"] });
  await expect(page.getByRole("tab", { name: "Ask", exact: true, selected: true })).toBeVisible();
  await expect(page.getByText("L273–275", { exact: true })).toBeVisible();
  await shot(page, "range-selected");
});

test("a quick prompt click sends the question with the selected code", async ({ page }) => {
  await lineNumber(page, 273).click();
  await lineNumber(page, 275).click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Explain this" }).click();

  await expect(page.getByRole("status")).toContainText("Sent");
  const sent = (await received()).at(-1)!;
  expect(sent).toContain(`<code-selection path="${IMPL}" side="new" start="273" end="275">`);
  expect(sent).toContain("export function responseText(part: ToolResponse): string {");
  expect(sent.trim().endsWith("Explain this")).toBe(true);

  // The question appears in the chat with a code chip, then the answer streams in.
  await expect(chat(page).getByRole("button", { name: /normalize\.ts L273–275/ })).toBeVisible();
  await expect(chat(page).getByText("Mock answer to: Explain this")).toBeVisible();
  await shot(page, "quick-prompt-answered");

  // The chip expands to the exact code that was sent.
  await chat(page).getByRole("button", { name: /normalize\.ts L273–275/ }).click();
  await expect(chat(page).locator("pre")).toContainText("Prefer response; legacy producers still send result");
  await shot(page, "chip-expanded");
});

test("typing and clicking the Ask button sends", async ({ page }) => {
  await lineNumber(page, 274).click();
  await askBox(page).click();
  await page.keyboard.type("Is this comment accurate?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByRole("status")).toContainText("Sent");
  await expect(askBox(page)).toHaveValue("");
  expect((await received()).at(-1)).toContain("Is this comment accurate?");
  await expect(chat(page).getByText("Mock answer to: Is this comment accurate?")).toBeVisible();
});

test("Enter sends, Shift+Enter adds a line", async ({ page }) => {
  await lineNumber(page, 274).click();
  await askBox(page).fill("first line");
  await askBox(page).press("Shift+Enter");
  await page.keyboard.type("second line");
  await expect(askBox(page)).toHaveValue("first line\nsecond line");
  await askBox(page).press("Enter");
  await expect(page.getByRole("status")).toContainText("Sent");
  expect((await received()).at(-1)).toContain("first line\nsecond line");
});

test("Escape and the close button close the box", async ({ page }) => {
  await lineNumber(page, 274).click();
  await expect(askBox(page)).toBeVisible();
  await askBox(page).press("Escape");
  await expect(askBox(page)).toBeHidden();

  await lineNumber(page, 274).click();
  await expect(askBox(page)).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(askBox(page)).toBeHidden();
});

test("earlier questions on the same lines are listed with their answers", async ({ page }) => {
  await lineNumber(page, 273).click();
  await page.getByRole("button", { name: "Who calls this?" }).click();
  await expect(chat(page).getByText("Mock answer to: Who calls this?")).toBeVisible();

  await askBox(page).press("Escape");
  await lineNumber(page, 273).click();
  await expect(page.getByText("Asked on these lines")).toBeVisible();
  await expect(page.getByRole("button", { name: /Who calls this\?.*answered/s })).toBeVisible();
  // The answer preview is plain text, not raw markdown.
  await expect(page.getByText("Mock answer to: Who calls this?", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/\*\*Who calls/)).toHaveCount(0);
  await shot(page, "history-with-answer");
});

test("a concern's Ask button opens the box on its line", async ({ page }) => {
  await page.getByRole("button", { name: "Ask about this" }).click();
  await expect(page.getByRole("tab", { name: "Ask", exact: true, selected: true })).toBeVisible();
  await expect(page.getByText("L275", { exact: true })).toBeVisible();
  await expect(askBox(page)).toBeFocused();
  await shot(page, "concern-ask");
});

test("a question asked while the agent is busy shows as queued, then gets answered", async ({ page }) => {
  await holdAgent(true);
  await lineNumber(page, 273).click();
  await page.getByRole("button", { name: "Could this break anything?" }).click();

  await expect(page.getByRole("status")).toContainText("once the agent finishes");
  await expect(chat(page).getByText(/Queued/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Could this break anything\?.*queued/s })).toBeVisible();
  await shot(page, "queued-while-busy");

  await holdAgent(false);
  await expect(chat(page).getByText(/Queued/)).toBeHidden();
  await expect(chat(page).getByText("Mock answer to: Could this break anything?")).toBeVisible();
  await shot(page, "queued-then-answered");
});

test("asking with the chat closed opens it", async ({ page }) => {
  await page.getByRole("button", { name: "Hide chat" }).click();
  await expect(chat(page)).toBeHidden();
  await lineNumber(page, 273).click();
  await page.getByRole("button", { name: "Explain this" }).click();
  await expect(chat(page)).toBeVisible();
  await expect(chat(page).getByText("Mock answer to: Explain this")).toBeVisible();
});
