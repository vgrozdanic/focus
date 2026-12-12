// Types shared by the server and the web UI.

export type PrSummary = {
  /** `owner/repo#number` */
  key: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  draft: boolean;
  author: string;
  authorAvatar?: string;
  createdAt: string;
  updatedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  headSha: string;
  /** Every team the PR requested, as `org/slug`, mine or not. */
  requestedTeams: string[];
};

export type PrGroup = {
  /** `@me`, `org/slug`, or `other` */
  key: string;
  name: string;
  prs: PrSummary[];
};

/** The review-request list as the server last fetched it. */
export type PrList = {
  groups: PrGroup[];
  /** When GitHub was last asked successfully. Missing until the first fetch. */
  fetchedAt?: string;
  /** When the next background refresh is due. */
  nextAt?: string;
  /** The last refresh failed; `groups` is the last good list. */
  error?: string;
  /** Open PRs (not yours) you already reviewed or commented on, with who spoke after you. */
  involved?: InvolvedPr[];
  /** Your own open PRs. */
  mine?: MyPr[];
  /** Open issues assigned to you or mentioning you. */
  issues?: IssueItem[];
  /** Others' open PRs that mention you. */
  mentionedPrs?: MentionedPr[];
  /** How often the server refreshes the list. */
  pollMs?: number;
};

/** Someone's latest comment or review on a PR. */
export type Activity = { login: string; at: string };

export type InvolvedPr = {
  pr: PrSummary;
  /** Your latest comment or review. */
  myLastAt: string;
  /** People (not bots, not you) who commented or reviewed after `myLastAt`, latest first. */
  others: Activity[];
};

/** An open GitHub issue. `kind` tells it apart from a PR wherever both appear (inbox, search). */
export type IssueSummary = {
  kind: "issue";
  /** `owner/repo#number`, the same form as a PR's key (they share one number space per repo). */
  key: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  authorAvatar?: string;
  createdAt: string;
  updatedAt: string;
  labels: string[];
};

/** An issue with its description and conversation, for the issue page. */
export type IssueDetails = IssueSummary & { body: string; state: string; assignees: string[]; comments: PrComment[] };

/** The latest time someone (not a bot, not you) @-mentioned you. */
export type Mention = { by: string; at: string };

export type IssueItem = {
  issue: IssueSummary;
  /** When it was (last) assigned to you; missing when only mentioned. */
  assignedAt?: string;
  mentioned?: Mention;
  /** Your latest comment on it. */
  myLastAt?: string;
  /** People who commented after your last word (assigned issues only), latest first. */
  others: Activity[];
};

/** Someone else's open PR that mentions you, whether or not you are a reviewer. */
export type MentionedPr = { pr: PrSummary; mentioned: Mention; myLastAt?: string };

/** A reviewer's current verdict on your PR. */
export type Verdict = { login: string; state: "APPROVED" | "CHANGES_REQUESTED"; at: string };

/** One of your own open PRs: who approved or asked for changes, and who commented since your last word. */
export type MyPr = {
  pr: PrSummary;
  /** Your latest comment or review on it (or when you opened it). */
  myLastAt: string;
  /** People (not bots) who commented after `myLastAt`, latest first. */
  others: Activity[];
  verdicts: Verdict[];
  decision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED";
  /** CI on the head commit: GitHub's combined status, missing when the repo has no checks. */
  checks?: "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED";
};

/** Why a PR is in the inbox. */
export type InboxReason =
  /** `team`: the team's name when the request reached you through a team rather than by name. */
  | { kind: "requested"; at: string; team?: string }
  | { kind: "guide"; at: string }
  | { kind: "comments"; at: string; from: string[] }
  | { kind: "approved"; at: string; from: string[] }
  | { kind: "changes"; at: string; from: string[] }
  | { kind: "assigned"; at: string }
  | { kind: "mentioned"; at: string; from: string[] };

/** `pr` is the PR, or the issue (`kind: "issue"`). */
export type InboxItem = { pr: PrSummary | IssueSummary; reasons: InboxReason[]; at: string };

/** What you have already looked at, per PR: the guide's `finishedAt`, and when you last opened the PR. */
/** `dismissed`: "Mark as read" in the inbox: hides every reason older than this until something new happens. */
export type Seen = Record<string, { guide?: number; activity?: string; dismissed?: string }>;

/** An auto-guide rule is on since `since`: PRs that arrive after that get a guide without asking. */
export type AutoRule = { enabled: boolean; since: string };

/** Model ids are scoped to a local CLI, e.g. pi/openai-codex/gpt-6.3-astra. */
export type ModelOption = { id: string; group: string; name: string };

export type Settings = {
  model?: string;
  /**
   * Which review requests reach the inbox: personal ones and those to the listed teams (`org/team-slug`). Requests from
   * any other team come in only once they have a guided review. With `autoGuide.enabled`, these same groups also get
   * guides automatically.
   */
  inbox: { personal: boolean; teams: string[] };
  autoGuide: {
    /** Prepare a guide for every new review request in the inbox groups. */
    enabled: boolean;
    /**
     * Derived by the server from `enabled` and `inbox` (see stampRules), never set by the browser: each group's rule and
     * since when it is on, so only PRs that arrive after that get a guide without asking.
     */
    personal: AutoRule;
    /** By group key (`org/team-slug`). */
    groups: Record<string, AutoRule>;
    skipDrafts: boolean;
    /** Regenerate a rule's guides when new commits are pushed. */
    rerunOnPush: boolean;
    /** At most this many guides run at once. */
    maxConcurrent: number;
  };
};

export const DEFAULT_SETTINGS: Settings = {
  inbox: { personal: true, teams: [] },
  autoGuide: { enabled: false, personal: { enabled: false, since: "" }, groups: {}, skipDrafts: true, rerunOnPush: false, maxConcurrent: 2 },
};

export type PrDetails = {
  key: string;
  repo: string;
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
  baseRef: string;
  headRef: string;
  /** The merge base the diff is taken against (not the base branch's current tip). */
  baseSha: string;
  headSha: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  draft: boolean;
  createdAt: string;
  files: { path: string; additions: number; deletions: number }[];
  labels: string[];
  commits: string[];
  /** Unified diff of the whole PR. */
  patch: string;
};

export type Severity = "blocker" | "major" | "minor" | "nit" | "question";

export type GuideConcern = {
  severity: Severity;
  file: string;
  /** Line in the new version of the file, when the concern points at one. */
  line?: number;
  comment: string;
};

export type GuideStep = {
  title: string;
  /** Markdown: what this part of the change does and why it matters. */
  explanation: string;
  /** Files to look at in this step, in reading order. */
  files: string[];
  /** Concrete things the reviewer should verify while reading this step. */
  checklist: string[];
  concerns: GuideConcern[];
};

export type Guide = {
  /** Markdown: what the PR does, in a few sentences. */
  summary: string;
  risk: "low" | "medium" | "high";
  riskReason: string;
  steps: GuideStep[];
  /** Files the agent judged not worth a close read (lockfiles, generated code, snapshots). */
  skippable: { file: string; reason: string }[];
};

/** A finished guide, and the commit it was written for. */
export type FinishedGuide = { guide: Guide; headSha: string; finishedAt: number };

/** `last`: the previous finished guide, kept while a rerun is in progress or after it fails. */
export type GuideState =
  | { status: "none" }
  | { status: "running"; headSha: string; startedAt: number; last?: FinishedGuide }
  | ({ status: "ready" } & FinishedGuide)
  | { status: "failed"; headSha: string; error: string; last?: FinishedGuide };

/** What the sidebar needs to label a PR: the run state, and when/for which commit the latest guide was written. */
export type GuideSummary = { status: GuideState["status"]; headSha?: string; finishedAt?: number };


/** One rendered chat item, flattened from the Pi Durable transcript. */
export type ChatItem =
  /** `queued`: admitted but waiting in the inbox until the running turn reaches a boundary. */
  | { kind: "user"; id: string; text: string; hidden?: boolean; queued?: boolean }
  | { kind: "assistant"; id: string; text: string; thinking?: string; streaming?: boolean }
  | { kind: "tool"; id: string; name: string; args: unknown; status: "running" | "done" | "error"; output?: string };

export type ReviewView = {
  model?: string;
  key: string;
  conversationId?: number;
  guide: GuideState;
  chat: ChatItem[];
  busy: boolean;
  error?: string;
};

export type Person = { login: string; avatar?: string };

export type PrComment = { id: string; author: Person; body: string; createdAt: string; url: string };

/** An inline review thread: a conversation pinned to lines of one file. */
export type ReviewThread = {
  id: string;
  path: string;
  /** Last line of the commented range in the current diff; missing when the thread is outdated. */
  line?: number;
  startLine?: number;
  /** Where the thread was first placed, for outdated threads. */
  originalLine?: number;
  side: "LEFT" | "RIGHT";
  resolved: boolean;
  outdated: boolean;
  comments: PrComment[];
};

export type ReviewVerdict = "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED" | "PENDING";

export type TimelineItem =
  | ({ kind: "comment" } & PrComment)
  | ({ kind: "review"; state: ReviewVerdict } & PrComment);

/** Reviews and comments on a PR, fetched separately from the diff because they change much more often. */
export type PrDiscussion = {
  /** GitHub's overall decision given branch protection; missing when the repo needs no reviews. */
  decision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED";
  /** Each reviewer's latest approval or change request. */
  verdicts: { author: Person; state: ReviewVerdict; at: string; url: string }[];
  /** Reviewers and teams still asked for a review. */
  pending: string[];
  /** General comments and review summaries, oldest first. */
  timeline: TimelineItem[];
  threads: ReviewThread[];
};
