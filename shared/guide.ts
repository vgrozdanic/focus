import type { FinishedGuide, GuideState, GuideSummary } from "./types.ts";

export function finishedGuide(state: GuideState): FinishedGuide | undefined {
  if (state.status === "ready") return { guide: state.guide, headSha: state.headSha, finishedAt: state.finishedAt };
  return state.status === "none" ? undefined : state.last;
}

export function guideSummary(state: GuideState): GuideSummary {
  const last = finishedGuide(state);
  return { status: state.status, headSha: last?.headSha, finishedAt: last?.finishedAt };
}

/**
 * `{ last }` when there is a previous guide, else nothing. Durable state must be strict JSON: a key holding
 * `undefined` is rejected ("non-JSON undefined"), so optional fields are left out rather than set to undefined.
 */
export const withLast = (last: FinishedGuide | undefined) => (last ? { last } : {});
