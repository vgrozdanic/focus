// The app shell: PR sidebar, resizable/collapsible panels, shortcuts, tooltips, and the chat panel.
import { expect, type Page, test } from "@playwright/test";
import { holdAgent, openPr, received, resetBackend, showAllPrs, shot, watchErrors } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  noErrors = watchErrors(page);
});
test.afterEach(() => noErrors());

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Pull requests" });
const chat = (page: Page) => page.getByRole("complementary", { name: "Chat" });
const width = (page: Page, name: string) => page.getByRole("complementary", { name }).evaluate((el) => Math.round(el.getBoundingClientRect().width));

test("sidebar: groups by team, opening a PR, collapsing a group", async ({ page }) => {
  await page.goto("/");
  await showAllPrs(page);
  await expect(sidebar(page).getByText("Requested from you")).toBeVisible();
  await expect(sidebar(page).getByText("runtime")).toBeVisible();
  await shot(page, "home");

  await sidebar(page).getByText("fix(parser): Prefer response field").click();
  await expect(page).toHaveURL(/#\/acme\/widgets\/42$/);
  await expect(page.getByRole("heading", { name: /Prefer response field/ })).toBeVisible();

  await sidebar(page).getByRole("button", { name: /runtime/ }).click();
  await expect(sidebar(page).getByText("fix(parser): Prefer response field")).toBeHidden();
});

test("tooltips on icons", async ({ page }) => {
  await openPr(page);
  for (const [label, expected] of [
    ["Refresh review requests", "Refresh review requests"],
    ["Hide pull requests", "Hide pull requests⌘B"],
    ["Hide chat", "Hide chat⌘L"],
    ["Open on GitHub", "Open on GitHub"],
  ] as const) {
    await page.getByLabel(label).first().hover();
    await expect(page.getByRole("tooltip")).toHaveText(expected.replace("⌘", process.platform === "darwin" ? "⌘" : "Ctrl+"));
    await page.mouse.move(800, 900);
  }
  await page.getByLabel("Refresh review requests").hover();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await shot(page, "tooltip");
});

test("panels resize by dragging, and remember their width", async ({ page }) => {
  await openPr(page);
  expect(await width(page, "Pull requests")).toBe(320);
  const drag = async (index: number, dx: number) => {
    const box = (await page.getByRole("separator").nth(index).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, 500);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, 500, { steps: 8 });
    await page.mouse.up();
  };
  await drag(0, 120);
  await drag(1, -150);
  expect(await width(page, "Pull requests")).toBe(440);
  expect(await width(page, "Chat")).toBe(570);
  await shot(page, "resized");
  await page.reload();
  await expect(chat(page)).toBeVisible();
  expect(await width(page, "Pull requests")).toBe(440);
  await page.getByRole("separator").first().dblclick();
  expect(await width(page, "Pull requests")).toBe(320);
});

test("panels close and reopen with buttons and shortcuts", async ({ page }) => {
  await openPr(page);
  await page.getByRole("button", { name: "Hide pull requests" }).click();
  await page.getByRole("button", { name: "Hide chat" }).click();
  await expect(sidebar(page)).toBeHidden();
  await expect(chat(page)).toBeHidden();
  await shot(page, "both-collapsed");

  // The nav rail's list buttons reopen the panel; clicking the open list's button again hides it.
  await page.getByRole("button", { name: "Inbox" }).click();
  await page.getByRole("button", { name: "Show chat" }).click();
  await expect(sidebar(page)).toBeVisible();
  await page.getByRole("button", { name: "Inbox" }).click();
  await expect(sidebar(page)).toBeHidden();
  await page.getByRole("button", { name: "All pull requests" }).click();
  await expect(sidebar(page)).toBeVisible();
  await expect(chat(page)).toBeVisible();

  await page.keyboard.press("ControlOrMeta+b");
  await expect(sidebar(page)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+l");
  await expect(chat(page)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("ControlOrMeta+l");
  await expect(sidebar(page)).toBeVisible();
  await expect(chat(page)).toBeVisible();
});

test("chat: send with the button, step context, tool output", async ({ page }) => {
  await openPr(page);
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(chat(page).getByText(/^Step 1 · /)).toBeVisible();
  await chat(page).getByPlaceholder("Ask about the changes…").fill("What is the riskiest part?");
  await chat(page).getByRole("button", { name: "Send" }).click();
  await expect(chat(page).getByText("Mock answer to: What is the riskiest part?")).toBeVisible();

  await chat(page).getByRole("button", { name: /read_file/ }).click();
  await expect(chat(page).locator("pre")).toBeVisible();
  await shot(page, "chat");
});

test("chat: the message box grows with wrapped text, and the step can be left out", async ({ page }) => {
  await openPr(page);
  await page.getByRole("button", { name: "Start reading" }).click();
  const box = chat(page).getByRole("textbox", { name: "Message" });
  await shot(page, "composer-empty");

  // Clicking the field's footer (not the textarea itself) still puts the cursor in the text.
  const field = box.locator("..");
  const { width, height } = (await field.boundingBox())!;
  await field.click({ position: { x: width / 2, y: height - 6 } });
  await expect(box).toBeFocused();

  const before = (await box.boundingBox())!.height;
  const long =
    "So this is an existing pattern in the codebase? Nothing new has been introduced in this PR, the aggregate helpers were already shared between spans and logs before this change, right?";
  await box.fill(long);
  // A long single line wraps; the box grows instead of scrolling it out of sight.
  await expect.poll(async () => (await box.boundingBox())!.height).toBeGreaterThan(before);
  expect(await box.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await expect(chat(page).getByText("for a new line")).toBeVisible();
  await shot(page, "composer-long");

  // Leave the step out with the mouse, then send with the mouse.
  await chat(page).getByRole("button", { name: "Leave this step out of the message" }).click();
  await expect(chat(page).getByRole("button", { name: "Include step 1" })).toBeVisible();
  await shot(page, "composer-no-context");
  await chat(page).getByRole("button", { name: "Send" }).click();
  await expect(chat(page).getByText(/^Mock answer to: So this is an existing pattern/)).toBeVisible();
  expect((await received()).at(-1)).toBe(long);
  await expect(box).toHaveValue("");

  // Put it back: the next message carries the step again.
  await chat(page).getByRole("button", { name: "Include step 1" }).click();
  await expect(chat(page).getByText(/^Step 1 · /)).toBeVisible();
  await box.fill("And the tests?");
  await chat(page).getByRole("button", { name: "Send" }).click();
  await expect(chat(page).getByText("Mock answer to: And the tests?")).toBeVisible();
  expect((await received()).at(-1)).toMatch(/^<viewing step="1">/);
});

test("chat: while the agent works, queue with the mouse or stop it", async ({ page }) => {
  await openPr(page);
  await holdAgent(true);
  await chat(page).getByPlaceholder(/Agent is working/).fill("Queued by click");
  await expect(chat(page).getByRole("button", { name: "Stop the agent" })).toBeVisible();
  await shot(page, "composer-busy");
  await chat(page).getByRole("button", { name: "Queue message" }).click();
  await expect(chat(page).getByText(/Queued/)).toBeVisible();
  await chat(page).getByRole("button", { name: "Stop the agent" }).click();
  await holdAgent(false);
});

test("chat: a message sent while busy is queued, then answered", async ({ page }) => {
  await openPr(page);
  await holdAgent(true);
  await chat(page).getByPlaceholder(/Agent is working/).fill("And the tests?");
  await chat(page).getByPlaceholder(/Agent is working/).press("Enter");
  await expect(chat(page).getByText(/Queued/)).toBeVisible();
  await shot(page, "chat-queued");
  await holdAgent(false);
  await expect(chat(page).getByText("Mock answer to: And the tests?")).toBeVisible();
});
