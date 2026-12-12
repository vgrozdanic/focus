// Flattens a Pi Durable conversation view (immutable entries + the live `pi.live` document) into chat items.
import type { AgentState } from "@earendil-works/pi-durable";
import type { ChatItem } from "../shared/types.ts";
import { GUIDE_MARKER } from "./agent.ts";
import { modelKey } from "./models.ts";

type Part = { type: string; text?: string; thinking?: string; id?: string; name?: string; arguments?: unknown };
type Message = { role: string; content: string | Part[]; toolCallId?: string; isError?: boolean };
type EntryLike = { id: number; kind: string; model?: Message[] };
type Slot = { callId: string; name: string; status: string; output?: string };
type Live = {
  run?: unknown;
  generation?: { message?: { content?: Part[] } };
  tools?: Slot[];
  runFailure?: { reason: string; detail?: string };
};

const textOf = (content: string | Part[]) =>
  typeof content === "string"
    ? content
    : content
        .filter((p) => p.type === "text")
        .map((p) => p.text ?? "")
        .join("");

function pushAssistant(items: ChatItem[], id: string, content: Part[], streaming: boolean) {
  const text = content.filter((p) => p.type === "text").map((p) => p.text ?? "").join("");
  const thinking = content.filter((p) => p.type === "thinking").map((p) => p.thinking ?? "").join("");
  if (text || thinking || streaming) items.push({ kind: "assistant", id, text, thinking: thinking || undefined, streaming });
  for (const part of content)
    if (part.type === "toolCall" && part.id)
      items.push({ kind: "tool", id: part.id, name: part.name ?? "tool", args: part.arguments, status: "running" });
}

export function toChat(view: { entries: readonly unknown[]; docs: Record<string, unknown> }): {
  model?: string;
  chat: ChatItem[];
  busy: boolean;
  error?: string;
} {
  const items: ChatItem[] = [];
  const tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  for (const raw of view.entries as EntryLike[]) {
    for (const [i, message] of (raw.model ?? []).entries()) {
      const id = `${raw.id}:${i}`;
      if (raw.kind === "pi.user" && message.role === "user") {
        const text = textOf(message.content);
        items.push(
          text.startsWith(GUIDE_MARKER)
            ? { kind: "user", id, text: "Prepare a guided review", hidden: true }
            : { kind: "user", id, text: text.includes("</pr>") ? text.slice(text.lastIndexOf("</pr>") + 5).trim() : text },
        );
      } else if (raw.kind === "pi.assistant" && message.role === "assistant" && Array.isArray(message.content)) {
        pushAssistant(items, id, message.content, false);
      } else if (raw.kind === "pi.tool-result" && message.toolCallId) {
        const tool = items.findLast((it) => it.kind === "tool" && it.id === message.toolCallId);
        if (tool?.kind === "tool") {
          tool.status = message.isError ? "error" : "done";
          tool.output = textOf(message.content).slice(0, 4_000);
        }
      }
    }
  }
  for (const it of items) if (it.kind === "tool") tools.set(it.id, it);

  const live = (view.docs["pi.live"] ?? {}) as Live;
  const partial = live.generation?.message?.content;
  if (partial) pushAssistant(items, "live", partial, true);
  for (const slot of live.tools ?? []) {
    const tool = tools.get(slot.callId) ?? items.findLast((it) => it.kind === "tool" && it.id === slot.callId);
    if (tool?.kind === "tool" && tool.status === "running" && slot.output) tool.output = slot.output.slice(-2_000);
  }
  // Inputs sent while the agent is busy wait in the inbox; show them now instead of when the run picks them up.
  const inbox = (view.docs["pi.inbox"] ?? { items: [] }) as { items: { id: number; mode: string; content?: unknown }[] };
  for (const queued of inbox.items) {
    if (queued.mode === "write" || queued.content === undefined) continue;
    const text = textOf(queued.content as string | Part[]);
    if (text.startsWith(GUIDE_MARKER)) continue;
    items.push({ kind: "user", id: `queued:${queued.id}`, text: text.includes("</pr>") ? text.slice(text.lastIndexOf("</pr>") + 5).trim() : text, queued: true });
  }
  const failure = live.runFailure;
  const model = (view.docs["pi.agent"] as AgentState | undefined)?.model;
  return {
    model: model && modelKey(model),
    chat: items,
    busy: live.run !== undefined,
    error: failure && !live.run ? `Last run failed: ${failure.reason}${failure.detail ? ` (${failure.detail})` : ""}` : undefined,
  };
}
