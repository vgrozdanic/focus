// The inbox: only PRs that need you now: asked of you personally, an unseen guide, or replies after your own comment.
import { expect, type Page, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { pollPrs, resetBackend, shot, watchErrors } from "./helpers.ts";

let noErrors: () => void;
test.beforeEach(async ({ page }) => {
  await resetBackend();
  // PRs other than the recorded one are not in the fixtures: opening them 404s on purpose.
  noErrors = watchErrors(page, [/404/]);
  await page.goto("/");
  await expect(page.locator("[data-inbox-row]").first()).toBeVisible();
});
test.afterEach(() => noErrors());

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Pull requests" });
// On the start page the inbox is the overview; with a PR open it is the sidebar list.
const item = (page: Page, title: RegExp) => page.locator("[data-inbox-row],[data-pr]", { hasText: title });
const count = (page: Page) => page.getByRole("button", { name: "Inbox" }).locator("[data-count]");
const fixture = (name: string) => JSON.parse(readFileSync(`e2e/fixtures/${name}.json`, "utf8"));

const sidebarItem = (page: Page, title: RegExp) => sidebar(page).locator("[data-pr]", { hasText: title });

const REQUESTED = /Add archive retention/;
const GUIDED = /Prefer response field/;
const REPLIED = /Drop an unused index/;
const MINE = /organization kill switch/;

test("the inbox is the default view and holds only the PRs that need you, with why", async ({ page }) => {
  await expect(count(page)).toHaveText("7");
  await expect(page.getByRole("button", { name: /^Mark as read/ })).toHaveCount(7);
  await expect(sidebar(page)).toHaveCount(0);
  await expect(item(page, REQUESTED).locator('[data-reason="requested"]')).toHaveText("Review requested");
  await expect(item(page, MINE).locator('[data-reason="approved"]')).toHaveText("Approved by reviewer-b");
  await expect(item(page, MINE).locator('[data-reason="comments"]')).toHaveText("New from reviewer-c");
  // Your other PR's change request came before your last comment: nothing new there.
  await expect(item(page, /Split the classifier registry/)).toHaveCount(0);
  await expect(item(page, GUIDED).locator('[data-reason="guide"]')).toHaveText("Guide ready");
  await expect(item(page, REPLIED).locator('[data-reason="comments"]')).toHaveText("New from alice");
  await page.getByRole("button", { name: "Inbox" }).hover();
  await expect(page.getByRole("tooltip")).toHaveText("Inbox: 7 PRs need you");
  await shot(page, "inbox");
});

test("opening a new guide takes the PR out of the inbox", async ({ page }) => {
  await item(page, GUIDED).locator("button").first().click();
  await expect(page.getByText("Reading order")).toBeVisible();
  await expect(item(page, GUIDED)).toHaveCount(0);
  await expect(count(page)).toHaveText("6");
});

test("opening a PR marks its replies seen; a later reply brings it back", async ({ page }) => {
  await item(page, REPLIED).locator("button").first().click();
  await expect(item(page, REPLIED)).toHaveCount(0);
  await expect(count(page)).toHaveText("6");

  const involved = fixture("involved");
  involved[0].others = [{ login: "alice", at: new Date(Date.now() + 60_000).toISOString() }, ...involved[0].others];
  await pollPrs({ involved });
  await expect(item(page, REPLIED).locator('[data-reason="comments"]')).toHaveText("New from alice") // the earlier reply was already seen;
  await shot(page, "reply-came-back");
});

test("a personal review request stays until you review it", async ({ page }) => {
  await item(page, REQUESTED).locator("button").first().click();
  await expect(page).toHaveURL(/10/);
  await expect(item(page, REQUESTED)).toBeVisible();
});

test("an empty inbox says so and what would land there", async ({ page }) => {
  const groups = fixture("prs").groups.filter((g: { key: string }) => g.key !== "@me");
  await pollPrs({ groups, involved: [], mine: [], issues: [], mentionedPrs: [] });
  await item(page, GUIDED).locator("button").first().click();
  await expect(page.getByText("Nothing needs you right now.")).toBeVisible();
  await expect(count(page)).toHaveCount(0);
  await shot(page, "inbox-empty");
});

test("Mark as read hides a PR without opening it, until something new happens", async ({ page }) => {
  await page.getByRole("button", { name: /^Mark as read: .*organization kill switch/ }).click();
  await expect(item(page, MINE)).toHaveCount(0);
  await expect(page).not.toHaveURL(/#\/acme\/widgets\/51$/);
  await expect(count(page)).toHaveText("6");

  // A new approval on your PR brings it back, with only the new news.
  const mine = fixture("mine");
  mine[0].verdicts.push({ login: "reviewer-d", state: "APPROVED", at: new Date(Date.now() + 60_000).toISOString() });
  await pollPrs({ mine });
  await expect(item(page, MINE).locator('[data-reason="approved"]')).toHaveText("Approved by reviewer-d");
  await expect(item(page, MINE).locator('[data-reason="comments"]')).toHaveCount(0);
  await shot(page, "dismissed-then-new-approval");
});

test("Mark all as read empties the inbox", async ({ page }) => {
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByRole("heading", { name: "All caught up" })).toBeVisible();
  await expect(count(page)).toHaveCount(0);
});

test("My pull requests: each reviewer's verdict and new comments", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Navigation" }).getByRole("button", { name: "My pull requests" });
  await nav.hover();
  await expect(page.getByRole("tooltip")).toHaveText("My pull requests (5)");
  await nav.click();
  await expect(page.getByRole("heading", { name: "My pull requests" })).toBeVisible();
  await expect(sidebarItem(page, MINE).locator('[data-verdict="APPROVED"]')).toHaveText("reviewer-b");
  await expect(sidebarItem(page, MINE).locator('[data-reason="comments"]')).toHaveText("New from reviewer-c");
  await expect(sidebarItem(page, /Split the classifier registry/).locator('[data-verdict="CHANGES_REQUESTED"]')).toHaveText("reviewer-c");
  // Sections, as on GitHub's dashboard.
  const section = (name: string) => sidebar(page).getByRole("region", { name });
  await expect(section("Needs action").locator("[data-pr]")).toHaveCount(2); // new comment; changes requested + failing checks
  await expect(section("Needs action").locator('[data-checks="FAILURE"]')).toHaveText("Checks failing");
  await expect(section("Ready to merge").locator("[data-pr]")).toHaveText(/Paginate the team members endpoint/);
  await expect(section("Waiting for review or checks").locator('[data-checks="PENDING"]')).toHaveText("Checks running");
  await expect(section("Drafts").locator("[data-pr]")).toHaveText(/Try a faster serializer/);
  await shot(page, "my-prs");
});

const TEAM_PR = /remove bold formatting inside link/; // requested from backend, no guide

test("team requests come in only with a guide, or when the team is turned on in Settings", async ({ page }) => {
  // A team request with a guide is in; one without is not.
  await expect(item(page, GUIDED).locator('[data-reason="requested"]')).toHaveText("Requested from runtime");
  await expect(item(page, TEAM_PR)).toHaveCount(0);

  await page.getByRole("button", { name: "Settings" }).click();
  const inboxSettings = page.getByRole("region", { name: "Inbox" });
  await expect(inboxSettings.getByRole("switch", { name: "Show in inbox: Requested from you personally" })).toHaveAttribute("aria-checked", "true");
  await inboxSettings.getByRole("switch", { name: "Show in inbox: backend" }).click();
  await expect(inboxSettings.getByRole("switch", { name: "Show in inbox: backend" })).toHaveAttribute("aria-checked", "true");
  // The sidebar inbox updates as soon as the setting is saved.
  await expect(sidebarItem(page, TEAM_PR).locator('[data-reason="requested"]')).toHaveText("Requested from backend");
  await shot(page, "settings-inbox");

  // Turning personal requests off drops the one without a guide.
  await inboxSettings.getByRole("switch", { name: "Show in inbox: Requested from you personally" }).click();
  await expect(inboxSettings.getByRole("switch", { name: "Show in inbox: Requested from you personally" })).toHaveAttribute("aria-checked", "false");

  await page.getByRole("button", { name: "Settings" }).click(); // back to the overview
  await expect(item(page, TEAM_PR).locator('[data-reason="requested"]')).toHaveText("Requested from backend");
  await expect(item(page, REQUESTED)).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("region", { name: "Review requested" }).locator("[data-inbox-row]")).toHaveCount(5); // 4 backend requests + the guided one
  await shot(page, "team-requests");

  // Opening a team request clears it; a team request stays on GitHub after you review.
  const seenSaved = page.waitForResponse((r) => r.url().includes("/20/seen"));
  await item(page, TEAM_PR).locator("button").first().click();
  await expect(page).toHaveURL(/20/);
  await seenSaved;
  await page.goto("/");
  await expect(page.locator("[data-inbox-row]").first()).toBeVisible();
  await expect(item(page, TEAM_PR)).toHaveCount(0);
});

test("a draft review request stays out of the inbox until it is marked ready", async ({ page }) => {
  const setDraft = (draft: boolean) => {
    const groups = fixture("prs").groups;
    const pr = groups.find((g: { key: string }) => g.key === "@me").prs[0];
    Object.assign(pr, { draft, ...(draft ? {} : { updatedAt: new Date().toISOString() }) });
    return pollPrs({ groups });
  };
  await expect(item(page, REQUESTED)).toBeVisible();
  await setDraft(true);
  await expect(item(page, REQUESTED)).toHaveCount(0);
  await expect(count(page)).toHaveText("6");
  await shot(page, "draft-hidden");
  await setDraft(false);
  await expect(item(page, REQUESTED).locator('[data-reason="requested"]')).toHaveText("Review requested");
});
