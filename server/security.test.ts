import assert from "node:assert/strict";
import test from "node:test";
import { isTrustedLocalRequest } from "./security.ts";

test("accepts loopback requests", () => {
  assert.equal(isTrustedLocalRequest("GET", "127.0.0.1:4848", undefined, undefined), true);
  assert.equal(isTrustedLocalRequest("GET", "localhost:4848", "http://localhost:5173", undefined), true);
  assert.equal(isTrustedLocalRequest("GET", "[::1]:4848", "http://[::1]:5173", undefined), true);
  assert.equal(isTrustedLocalRequest("POST", "127.0.0.1:4848", undefined, "application/json; charset=utf-8"), true);
});

test("rejects rebinding, cross-site, and form-post requests", () => {
  assert.equal(isTrustedLocalRequest("GET", "example.com", undefined, undefined), false);
  assert.equal(isTrustedLocalRequest("GET", "127.0.0.1:4848", "https://example.com", undefined), false);
  assert.equal(isTrustedLocalRequest("GET", undefined, undefined, undefined), false);
  assert.equal(isTrustedLocalRequest("POST", "127.0.0.1:4848", undefined, "application/x-www-form-urlencoded"), false);
  assert.equal(isTrustedLocalRequest("POST", "127.0.0.1:4848", undefined, undefined), false);
});
