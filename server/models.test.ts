import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("discover CLI models, pin a PR, and continue through review tools after switching", { timeout: 15_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "focus-test-"));
  const env = process.env;
  process.env = { ...env, FOCUS_HOME: join(dir, "state"), PATH: dir, PI_CLAUDE_CODE_COMMAND: join(dir, "missing") };
  const mask = process.umask();
  t.after(() => {
    process.env = env;
    process.umask(mask);
    rmSync(dir, { recursive: true, force: true });
  });
  const cli = (name: string, script: string) => writeFileSync(join(dir, name), `#!${process.execPath}\n${script}`, { mode: 0o700 });
  cli("gh", `if (process.argv[3] === 'view') console.log(JSON.stringify({
    number: 42, title: 'Test', body: '', author: { login: 'test' }, baseRefOid: 'base', headRefOid: 'head',
    labels: [], commits: [], changedFiles: 1, files: [{ path: 'a.ts', additions: 1, deletions: 0 }]
  }))`);
  cli("pi", `const args = process.argv.slice(2);
    if (args.includes('--list-models')) console.log('provider model context max-out thinking images\\nlocal fast 128K 16K yes no');
    else if (args.includes('--no-tools') && args.includes('--no-mcp') && args.includes('local/fast')) {
      const prompt = require('node:fs').readFileSync(0, 'utf8');
      if (prompt.includes('First question')) console.log(JSON.stringify({text:'First answer'}));
    }`);
  cli("codex", `const args = process.argv.slice(2);
    if (args[0] === 'debug') console.log(JSON.stringify({models:[
      {slug:'test', visibility:'list', context_window:128000}, {slug:'hidden', visibility:'hide', context_window:128000}
    ]}));
    if (args[0] === 'exec' && args.includes('--ignore-user-config') && args.includes('read-only') && args.includes('shell_tool')) {
      const prompt = require('node:fs').readFileSync(0, 'utf8');
      if (!prompt.includes('First answer')) process.exit(1);
      if (prompt.includes("Follow up")) console.log(JSON.stringify({text:"Done"}));
      else if (!prompt.includes('"role":"toolResult"')) console.log(JSON.stringify({tool:'list_changed_files', arguments:{}}));
      else console.log(JSON.stringify({tool:'submit_guided_review', arguments:{
        summary:'Test', risk:'low', riskReason:'Small', skippable:[],
        steps:[{title:'Read', explanation:'Test', files:['a.ts'], checklist:[], concerns:[]}]
      }}));
    }`);

  const { discoverModels } = await import("./models.ts");
  const agent = await import("./agent.ts");
  const { settings } = await import("./local.ts");
  const { toChat } = await import("./view.ts");
  try {
    assert.deepEqual((await discoverModels()).map((m) => m.id), ["codex/test", "pi/local/fast"]);
    settings.set({ ...settings.get(), model: "pi/local/fast" });
    const conversation = await agent.chat("a/b#42", "a/b", 42, "First question");
    await conversation.waitForIdle(ctx);
    settings.set({ ...settings.get(), model: "codex/test" });
    const watch = await conversation.watch(ctx);
    const view = toChat(watch.value);
    await watch.stop();
    assert.equal(view.error, undefined);
    assert.equal(view.model, "pi/local/fast");
    assert.equal(await agent.switchModel("a/b", 42, "codex/test", false), undefined);
    assert.equal((await agent.switchModel("a/b", 42, "codex/test", true))?.id, conversation.id);
    await agent.startGuide("a/b#42", "a/b", 42);
    assert.equal(await agent.switchModel("a/b", 42, "pi/local/fast", true), undefined);
    await conversation.waitForIdle(ctx);
    assert.equal((await agent.prState(conversation))?.guide.status, "ready");
    await agent.chat("a/b#42", "a/b", 42, "Follow up");
    await conversation.waitForIdle(ctx);
    const after = await conversation.watch(ctx);
    const review = toChat(after.value);
    await after.stop();
    assert.equal(review.model, "codex/test");
    assert.ok(review.chat.some((item) => item.kind === "tool" && item.name === "list_changed_files" && item.status === "done"));
    assert.ok(review.chat.some((item) => item.kind === "assistant" && item.text === "Done"));
  } finally {
    await agent.shutdown();
  }
});
