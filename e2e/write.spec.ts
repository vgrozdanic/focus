// Writing to GitHub: PR comments, reviews (approve / request changes), inline comments, thread replies and resolving.
import { expect, type Page, test } from "@playwright/test";
import { IMPL, lineNumber, openPr, resetBackend, shot, watchErrors, writes } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  // Error-path tests make the mock answer 500 on purpose.
  noErrors = watchErrors(page, [/500/]);
  await openPr(page);
});
test.afterEach(() => noErrors());

const conversation = (page: Page) => page.getByRole("region", { name: "Conversation" });
const status = (page: Page) => page.getByLabel("Review status");
const thread = (page: Page, id: string) => page.locator(`[data-thread="${id}"]`);

test("approve from the header, with an optional comment", async ({ page }) => {
  await page.getByRole("button", { name: "Review", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Submit a review" });
  await expect(dialog.getByRole("radio", { name: /Approve/ })).toBeChecked();
  await shot(page, "review-dialog");
  await dialog.getByRole("button", { name: "Submit review" }).click(); // no comment needed to approve
  await expect(dialog).toBeHidden();
  expect((await writes()).at(-1)).toMatchObject({ kind: "review", event: "APPROVE", body: "" });
  await status(page).getByText("Approved").hover();
  await expect(page.getByRole("tooltip")).toContainText("octocat");
  await expect(conversation(page).locator("ol > li").last()).toContainText("octocatapproved");
});

test("request changes needs a comment", async ({ page }) => {
  await page.getByRole("button", { name: "Review", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Submit a review" });
  await dialog.getByRole("radio", { name: /Request changes/ }).check();
  await expect(dialog.getByRole("button", { name: "Submit review" })).toBeDisabled();
  await dialog.getByRole("textbox").fill("Please add a test for both fields.");
  await dialog.getByRole("button", { name: "Submit review" }).click();
  await expect(dialog).toBeHidden();
  expect((await writes()).at(-1)).toMatchObject({ kind: "review", event: "REQUEST_CHANGES", body: "Please add a test for both fields." });
  await expect(conversation(page).locator("ol > li").last()).toContainText("Please add a test for both fields.");
});

test("Escape and a click outside close the review dialog", async ({ page }) => {
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByText("Reading order").click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("a PR comment from under the conversation; Cmd+Enter posts it", async ({ page }) => {
  const box = conversation(page).getByPlaceholder("Leave a comment on the PR…");
  await box.fill("Thanks!\n\nLooks good overall.");
  await box.press("ControlOrMeta+Enter");
  await expect(box).toHaveValue("");
  expect((await writes()).at(-1)).toMatchObject({ kind: "comment", body: "Thanks!\n\nLooks good overall." });
  await expect(conversation(page).locator("ol > li").last()).toContainText("Looks good overall.");

  await box.fill("Second one");
  await conversation(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(conversation(page).locator("ol > li").last()).toContainText("Second one");
  await conversation(page).scrollIntoViewIfNeeded();
  await shot(page, "commented");
});

test("GitHub's error is shown and the text is kept", async ({ page }) => {
  const box = conversation(page).getByPlaceholder("Leave a comment on the PR…");
  await box.fill("this will FAIL");
  await conversation(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(conversation(page).getByRole("alert")).toContainText("GitHub said:");
  await expect(box).toHaveValue("this will FAIL");
});

test("Comment now posts an inline comment at once; it becomes a thread there", async ({ page }) => {
  await page.getByRole("button", { name: "Start reading" }).click();
  await lineNumber(page, 273).click();
  await lineNumber(page, 274).click({ modifiers: ["Shift"] });
  await page.getByRole("tab", { name: "Comment", exact: true }).click();
  const box = page.getByPlaceholder("Comment on these lines…");
  await expect(box).toBeFocused();
  await box.fill("Can this be a constant?");
  await shot(page, "inline-comment");
  await page.getByRole("button", { name: "Comment now" }).click();
  expect((await writes()).at(-1)).toMatchObject({ kind: "inline", path: IMPL, line: 274, startLine: 273, side: "RIGHT", body: "Can this be a constant?" });
  await expect(box).toBeHidden();
  await expect(page.locator("[data-thread]", { hasText: "Can this be a constant?" })).toContainText("L273–274");
});

test("reply to a thread, then resolve and unresolve it", async ({ page }) => {
  await page.getByRole("button", { name: "Start reading" }).click();
  await thread(page, "t1").getByRole("button", { name: "Reply", exact: true }).click();
  await thread(page, "t1").getByPlaceholder("Reply…").fill("Swapped, see the latest commit.");
  await thread(page, "t1").getByRole("button", { name: "Reply", exact: true }).click();
  await expect(thread(page, "t1")).toContainText("Swapped, see the latest commit.");
  expect((await writes()).at(-1)).toMatchObject({ kind: "reply", thread: "t1" });

  await thread(page, "t1").getByRole("button", { name: "Resolve" }).click();
  await expect(thread(page, "t1")).toContainText("Resolved");
  // It stays open after you resolve it yourself (it starts collapsed only when loaded already resolved).
  await thread(page, "t1").getByRole("button", { name: "Unresolve" }).click();
  await expect(thread(page, "t1").getByText("Resolved")).toHaveCount(0);
  await shot(page, "thread-replied");
});

test("pending comments collect and go out with the review in one submission", async ({ page }) => {
  await page.getByRole("button", { name: "Start reading" }).click();
  const comment = async (from: number, to: number, body: string) => {
    await lineNumber(page, from).click();
    if (to !== from) await lineNumber(page, to).click({ modifiers: ["Shift"] });
    await page.getByRole("tab", { name: "Comment", exact: true }).click();
    await page.getByPlaceholder("Comment on these lines…").fill(body);
    await page.getByRole("button", { name: "Add to review" }).click();
  };
  await comment(273, 274, "Name this constant.");
  await comment(275, 275, "What if both are missing?");
  expect(await writes()).toHaveLength(0); // nothing posted yet
  await expect(page.locator("[data-draft]")).toHaveCount(2);
  await expect(page.locator("[data-draft]").first()).toContainText("Pending");
  await shot(page, "pending-comments");

  // They survive a reload.
  await page.reload();
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.locator("[data-draft]")).toHaveCount(2);

  // Delete one, then finish the review: a comment-only review needs no extra text when it carries comments.
  await page.locator("[data-draft]", { hasText: "What if both are missing?" }).getByRole("button", { name: "Delete pending comment" }).click();
  await page.getByRole("button", { name: "Review (1 pending)" }).click();
  const dialog = page.getByRole("dialog", { name: "Submit a review" });
  await expect(dialog).toContainText("Your 1 pending comment goes out with this review.");
  await dialog.getByRole("radio", { name: /Comment/ }).check();
  await dialog.getByRole("button", { name: "Submit review" }).click();
  await expect(dialog).toBeHidden();
  const sent = (await writes()).at(-1)!;
  expect(sent).toMatchObject({ kind: "review", event: "COMMENT", body: "" });
  expect(sent.comments).toEqual([{ path: IMPL, line: 274, startLine: 273, side: "RIGHT", startSide: "RIGHT", body: "Name this constant." }]);
  await expect(page.locator("[data-draft]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review", exact: true })).toBeVisible();
});
