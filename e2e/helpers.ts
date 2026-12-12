import { type Page, type TestInfo, expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { basename, join } from "node:path";

export const MOCK = "http://127.0.0.1:4850";
export const PR_HASH = "#/acme/widgets/42";
export const IMPL = "src/messages/normalize.ts";

export async function resetBackend(opts: { guide?: "none" | "ready" | "stale" | "running" | "failed" } = {}) {
  await fetch(`${MOCK}/__test/reset`, { method: "POST", body: JSON.stringify(opts) });
}
export async function holdAgent(hold: boolean) {
  await fetch(`${MOCK}/__test/busy`, { method: "POST", body: JSON.stringify({ hold }) });
}
/** Simulates the server's background PR poll (see /__test/prs in the mock server). */
export async function pollPrs(body: { groups?: unknown[]; involved?: unknown[]; mine?: unknown[]; issues?: unknown[]; mentionedPrs?: unknown[]; error?: string; fetchedAt?: string }) {
  await fetch(`${MOCK}/__test/prs`, { method: "POST", body: JSON.stringify(body) });
}
/** What the UI posted to "GitHub" (comments, reviews, inline comments, replies, resolves). */
export async function writes(): Promise<Record<string, unknown>[]> {
  return (await fetch(`${MOCK}/__test/writes`)).json();
}
export async function received(): Promise<string[]> {
  return (await fetch(`${MOCK}/__test/received`)).json();
}

/** Saves a named screenshot to e2e/screenshots/<spec>/<name>.png and attaches it to the HTML report. */
export async function shot(page: Page, name: string, testInfo: TestInfo = test.info()) {
  const dir = join("e2e", "screenshots", basename(testInfo.file, ".spec.ts"));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}.png`);
  // Finish CSS transitions first, so a switch just clicked shows its new state rather than mid-slide.
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** Fails the test on any uncaught page error or console error, except those matching `ignore`. */
export function watchErrors(page: Page, ignore: RegExp[] = []) {
  const errors: string[] = [];
  const keep = (text: string) => !ignore.some((re) => re.test(text)) && errors.push(text);
  page.on("pageerror", (e) => keep(String(e)));
  page.on("console", (m) => m.type() === "error" && keep(m.text()));
  return () => expect(errors, "page errors").toEqual([]);
}

export async function openPr(page: Page) {
  await page.goto(`/${PR_HASH}`);
  await expect(page.getByRole("heading", { name: /Prefer response field/ })).toBeVisible();
}

/** The line-number cell of a diff line (inside the diff's shadow DOM; Playwright pierces it). */
export const lineNumber = (page: Page, n: number, type = "change-addition") =>
  page.locator(`[data-column-number="${n}"][data-line-type="${type}"]`).first();

export const askBox = (page: Page) => page.getByPlaceholder("Ask about these lines…");

/** Switches the PR panel from the inbox (the default) to the grouped list of all PRs. */
export async function showAllPrs(page: Page) {
  await page.getByRole("navigation", { name: "Navigation" }).getByRole("button", { name: "All pull requests" }).click();
  await expect(page.getByRole("heading", { name: "All pull requests" })).toBeVisible();
}
