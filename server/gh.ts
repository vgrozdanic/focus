// Thin wrapper over the `gh` CLI. Every GitHub call goes through the user's existing `gh auth` login.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Activity, InvolvedPr, IssueDetails, IssueItem, IssueSummary, Mention, MentionedPr, MyPr, Person, PrComment, PrDetails, PrDiscussion, PrGroup, PrSummary, ReviewVerdict, Verdict } from "../shared/types.ts";

const run = promisify(execFile);

async function gh(args: string[]): Promise<string> {
  const { stdout } = await run("gh", args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

async function ghJson<T>(args: string[]): Promise<T> {
  return JSON.parse(await gh(args)) as T;
}

/** Small TTL cache so the sidebar can refresh often without hammering GitHub. */
function cached<T>(ttlMs: number, load: () => Promise<T>) {
  let value: { at: number; data: Promise<T> } | undefined;
  return (force = false) => {
    if (force || !value || Date.now() - value.at > ttlMs) {
      const data = load();
      value = { at: Date.now(), data };
      data.catch(() => (value = undefined));
    }
    return value.data;
  };
}

export const viewer = cached(60 * 60_000, async () =>
  (await gh(["api", "user", "--jq", ".login"])).trim(),
);

/** Teams the viewer belongs to, as `org/slug`. Needs the `read:org` scope. */
export const myTeams = cached(30 * 60_000, async () => {
  const lines = await gh(["api", "user/teams", "--paginate", "--jq", ".[] | \"\\(.organization.login)/\\(.slug)\t\\(.name)\""]);
  const teams = new Map<string, string>();
  for (const line of lines.split("\n")) {
    const [key, name] = line.split("\t");
    if (key) teams.set(key, name ?? key);
  }
  return teams;
});

const SEARCH_QUERY = `query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number title url isDraft createdAt updatedAt additions deletions changedFiles headRefOid
        repository { nameWithOwner }
        author { login avatarUrl }
        reviewRequests(first: 30) {
          nodes { requestedReviewer { __typename ... on Team { slug name organization { login } } ... on User { login } } }
        }
      }
    }
  }
}`;

type SearchNode = {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  headRefOid: string;
  repository: { nameWithOwner: string };
  author: { login: string; avatarUrl: string } | null;
  reviewRequests: {
    nodes: {
      requestedReviewer:
        | { __typename: "Team"; slug: string; name: string; organization: { login: string } }
        | { __typename: "User"; login: string }
        | { __typename: string }
        | null;
    }[];
  };
};

async function searchReviewRequests(): Promise<SearchNode[]> {
  // Search pages can shift while PRs update between requests, returning a PR twice: keep each once.
  const nodes = new Map<string, SearchNode>();
  let after: string | undefined;
  for (let page = 0; page < 6; page++) {
    const args = ["api", "graphql", "-f", `query=${SEARCH_QUERY}`, "-f", "q=is:open is:pr review-requested:@me archived:false"];
    if (after) args.push("-f", `after=${after}`);
    const res = await ghJson<{ data: { search: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: SearchNode[] } } }>(args);
    for (const n of res.data.search.nodes) if (n?.number) nodes.set(`${n.repository.nameWithOwner}#${n.number}`, n);
    if (!res.data.search.pageInfo.hasNextPage) break;
    after = res.data.search.pageInfo.endCursor;
  }
  return [...nodes.values()];
}

export const DIRECT_GROUP = "@me";

function summaryOf(node: Omit<SearchNode, "reviewRequests">): PrSummary {
  return {
    key: `${node.repository.nameWithOwner}#${node.number}`,
    repo: node.repository.nameWithOwner,
    number: node.number,
    title: node.title,
    url: node.url,
    draft: node.isDraft,
    author: node.author?.login ?? "ghost",
    authorAvatar: node.author?.avatarUrl,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    additions: node.additions,
    deletions: node.deletions,
    changedFiles: node.changedFiles,
    headSha: node.headRefOid,
    requestedTeams: [],
  };
}

const PR_FIELDS_GQL = `number title url isDraft createdAt updatedAt additions deletions changedFiles headRefOid
        repository { nameWithOwner }
        author { login avatarUrl }`;

const INVOLVED_QUERY = `query($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        ${PR_FIELDS_GQL}
        comments(last: 50) { nodes { createdAt author { __typename login } } }
        reviews(last: 50) { nodes { submittedAt author { __typename login } } }
      }
    }
  }
}`;

type Actor = { __typename: string; login: string } | null;
type InvolvedNode = Omit<SearchNode, "reviewRequests"> & {
  comments: { nodes: { createdAt: string; author: Actor }[] };
  reviews: { nodes: { submittedAt: string | null; author: Actor }[] };
};

const MY_PRS_QUERY = `query($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        ${PR_FIELDS_GQL}
        reviewDecision
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
        comments(last: 50) { nodes { createdAt author { __typename login } } }
        reviews(last: 50) { nodes { submittedAt state author { __typename login } } }
      }
    }
  }
}`;

/**
 * Your own open PRs, with each reviewer's current verdict and who commented after your last comment or review.
 * Inline comments arrive as COMMENTED reviews; approvals and change requests are verdicts, not comments.
 */
export async function myPrs(): Promise<MyPr[]> {
  const login = await viewer();
  type Node = Omit<SearchNode, "reviewRequests"> & {
    reviewDecision: MyPr["decision"] | null;
    commits: { nodes: { commit: { statusCheckRollup: { state: NonNullable<MyPr["checks"]> } | null } }[] };
    comments: { nodes: { createdAt: string; author: Actor }[] };
    reviews: { nodes: { submittedAt: string | null; state: string; author: Actor }[] };
  };
  const res = await ghJson<{ data: { search: { nodes: Node[] } } }>([
    "api", "graphql", "-f", `query=${MY_PRS_QUERY}`, "-f", "q=is:open is:pr author:@me archived:false",
  ]);
  return res.data.search.nodes
    .filter((n) => n?.number)
    .map((node) => {
      const reviews = node.reviews.nodes.filter((r) => r.submittedAt);
      const mine = [node.createdAt, ...node.comments.nodes.filter((c) => c.author?.login === login).map((c) => c.createdAt), ...reviews.filter((r) => r.author?.login === login).map((r) => r.submittedAt!)];
      const myLastAt = mine.sort().at(-1)!;
      const talk = [
        ...node.comments.nodes.map((c) => ({ author: c.author, at: c.createdAt })),
        ...reviews.filter((r) => r.state === "COMMENTED").map((r) => ({ author: r.author, at: r.submittedAt! })),
      ];
      const latest = new Map<string, string>();
      for (const e of talk) {
        if (isBot(e.author) || e.author!.login === login || e.at <= myLastAt) continue;
        if ((latest.get(e.author!.login) ?? "") < e.at) latest.set(e.author!.login, e.at);
      }
      // Each reviewer's latest verdict; a dismissed review withdraws it.
      const verdicts = new Map<string, Verdict | undefined>();
      for (const r of reviews.sort((a, b) => a.submittedAt!.localeCompare(b.submittedAt!))) {
        if (isBot(r.author) || r.author!.login === login) continue;
        if (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED") verdicts.set(r.author!.login, { login: r.author!.login, state: r.state, at: r.submittedAt! });
        else if (r.state === "DISMISSED") verdicts.delete(r.author!.login);
      }
      return {
        pr: summaryOf(node),
        myLastAt,
        others: [...latest].map(([who, at]) => ({ login: who, at })).sort((a, b) => b.at.localeCompare(a.at)),
        verdicts: [...verdicts.values()].filter((v): v is Verdict => !!v),
        decision: node.reviewDecision ?? undefined,
        checks: node.commits.nodes[0]?.commit.statusCheckRollup?.state,
      };
    })
    .sort((a, b) => b.pr.updatedAt.localeCompare(a.pr.updatedAt));
}

const ISSUE_FIELDS = `number title url createdAt updatedAt body
        repository { nameWithOwner }
        author { login avatarUrl }
        comments(last: 50) { nodes { createdAt body author { __typename login } } }`;

const ISSUES_QUERY = `query($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    nodes {
      ... on Issue {
        ${ISSUE_FIELDS}
        labels(first: 10) { nodes { name } }
        timelineItems(last: 20, itemTypes: [ASSIGNED_EVENT]) { nodes { ... on AssignedEvent { createdAt assignee { ... on User { login } } } } }
      }
    }
  }
}`;

const MENTIONED_PRS_QUERY = `query($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        ${PR_FIELDS_GQL}
        body
        comments(last: 50) { nodes { createdAt body author { __typename login } } }
        reviews(last: 30) { nodes { submittedAt body author { __typename login } comments(first: 20) { nodes { createdAt body author { __typename login } } } } }
      }
    }
  }
}`;

type Said = { at: string; body: string; author: Actor };

/** The latest @-mention of `login` by a person (not a bot, not you), and your own latest comment. */
function mentionsIn(said: Said[], login: string) {
  // Logins are letters, digits and hyphens: safe in a pattern. "@me" counts, "@me-too" and "x@me.com" don't.
  const re = new RegExp(`(^|[^\\w/-])@${login}(?![\\w-])`, "i");
  let mention: Mention | undefined;
  let myLastAt: string | undefined;
  for (const s of said) {
    if (s.author?.login === login) {
      if (!myLastAt || s.at > myLastAt) myLastAt = s.at;
    } else if (!isBot(s.author) && re.test(s.body) && (!mention || s.at > mention.at)) {
      mention = { by: s.author!.login, at: s.at };
    }
  }
  return { mention, myLastAt };
}

/**
 * Open issues assigned to you or mentioning you, and others' open PRs mentioning you (updated in the last 30 days).
 * The 30-day limit is only for PRs; issues that mention you are listed however old.
 * Mentions are found in descriptions, comments and review comments, so a fresh mention can bring an item back.
 */
export async function issuesAndMentions(): Promise<{ issues: IssueItem[]; mentionedPrs: MentionedPr[] }> {
  const login = await viewer();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  type IssueNode = {
    number: number;
    title: string;
    url: string;
    createdAt: string;
    updatedAt: string;
    body: string;
    repository: { nameWithOwner: string };
    author: { login: string; avatarUrl?: string } | null;
    comments: { nodes: { createdAt: string; body: string; author: Actor }[] };
    labels: { nodes: { name: string }[] };
    timelineItems: { nodes: { createdAt?: string; assignee?: { login?: string } }[] };
  };
  type PrNode = Omit<SearchNode, "reviewRequests"> & {
    body: string;
    comments: { nodes: { createdAt: string; body: string; author: Actor }[] };
    reviews: { nodes: { submittedAt: string | null; body: string; author: Actor; comments: { nodes: { createdAt: string; body: string; author: Actor }[] } }[] };
  };
  const search = <T>(query: string, q: string) =>
    ghJson<{ data: { search: { nodes: T[] } } }>(["api", "graphql", "-f", `query=${query}`, "-f", `q=${q}`]).then((r) => r.data.search.nodes.filter((n) => (n as { number?: number })?.number));
  const [assigned, mentionedIssues, prs] = await Promise.all([
    search<IssueNode>(ISSUES_QUERY, "is:open is:issue archived:false assignee:@me"),
    // No date limit, like assignments: the Issues list shows every open issue that mentions you. The inbox applies its
    // own ISSUE_WINDOW_DAYS, so old mentions stay out of it.
    search<IssueNode>(ISSUES_QUERY, "is:open is:issue archived:false mentions:@me"),
    search<PrNode>(MENTIONED_PRS_QUERY, `is:open is:pr archived:false mentions:@me -author:@me updated:>=${since}`),
  ]);

  const issues = new Map<string, IssueItem>();
  for (const node of [...assigned, ...mentionedIssues]) {
    const key = `${node.repository.nameWithOwner}#${node.number}`;
    if (issues.has(key)) continue;
    const said: Said[] = [
      { at: node.createdAt, body: node.body, author: node.author ? { __typename: "User", login: node.author.login } : null },
      ...node.comments.nodes.map((c) => ({ at: c.createdAt, body: c.body, author: c.author })),
    ];
    const { mention, myLastAt } = mentionsIn(said, login);
    const assignedAt = node.timelineItems.nodes.filter((t) => t.assignee?.login === login && t.createdAt).map((t) => t.createdAt!).sort().at(-1);
    const isAssigned = assigned.includes(node);
    const latest = new Map<string, string>();
    if (isAssigned)
      for (const c of node.comments.nodes) {
        if (isBot(c.author) || c.author!.login === login || c.createdAt <= (myLastAt ?? assignedAt ?? "")) continue;
        if ((latest.get(c.author!.login) ?? "") < c.createdAt) latest.set(c.author!.login, c.createdAt);
      }
    issues.set(key, {
      issue: {
        kind: "issue",
        key,
        repo: node.repository.nameWithOwner,
        number: node.number,
        title: node.title,
        url: node.url,
        author: node.author?.login ?? "ghost",
        authorAvatar: node.author?.avatarUrl,
        createdAt: node.createdAt,
        updatedAt: node.updatedAt,
        labels: node.labels.nodes.map((l) => l.name),
      },
      assignedAt: isAssigned ? (assignedAt ?? node.createdAt) : undefined,
      mentioned: mention,
      myLastAt,
      others: [...latest].map(([who, at]) => ({ login: who, at })).sort((a, b) => b.at.localeCompare(a.at)),
    });
  }

  const mentionedPrs: MentionedPr[] = [];
  for (const node of prs) {
    const said: Said[] = [
      { at: node.createdAt, body: node.body, author: node.author ? { __typename: "User", login: node.author.login } : null },
      ...node.comments.nodes.map((c) => ({ at: c.createdAt, body: c.body, author: c.author })),
      ...node.reviews.nodes.flatMap((r) => [
        ...(r.submittedAt ? [{ at: r.submittedAt, body: r.body, author: r.author }] : []),
        ...r.comments.nodes.map((c) => ({ at: c.createdAt, body: c.body, author: c.author })),
      ]),
    ];
    const { mention, myLastAt } = mentionsIn(said, login);
    if (mention) mentionedPrs.push({ pr: summaryOf(node), mentioned: mention, myLastAt });
  }

  const byUpdate = <T extends { issue?: IssueSummary; pr?: PrSummary }>(a: T, b: T) =>
    (b.issue ?? b.pr)!.updatedAt.localeCompare((a.issue ?? a.pr)!.updatedAt);
  return { issues: [...issues.values()].sort(byUpdate), mentionedPrs: mentionedPrs.sort(byUpdate) };
}

/** Apps and bots (CI, linters, issue linkers) never put a PR in your inbox. */
const isBot = (a: Actor) => !a || a.__typename !== "User" || /\[bot\]$|-bot$/i.test(a.login);

/**
 * Open PRs (not yours) you reviewed or commented on in the last 30 days, with who commented or reviewed after you.
 * Inline review comments count too: each reply is submitted as a review.
 */
export async function involvedPrs(): Promise<InvolvedPr[]> {
  const login = await viewer();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const base = `is:open is:pr archived:false -author:@me updated:>=${since}`;
  const results = await Promise.all(
    [`${base} reviewed-by:@me`, `${base} commenter:@me`].map((q) =>
      ghJson<{ data: { search: { nodes: InvolvedNode[] } } }>(["api", "graphql", "-f", `query=${INVOLVED_QUERY}`, "-f", `q=${q}`]),
    ),
  );
  const byKey = new Map<string, InvolvedNode>();
  for (const res of results) for (const n of res.data.search.nodes) if (n?.number) byKey.set(`${n.repository.nameWithOwner}#${n.number}`, n);

  const out: InvolvedPr[] = [];
  for (const node of byKey.values()) {
    const events = [
      ...node.comments.nodes.map((c) => ({ author: c.author, at: c.createdAt })),
      ...node.reviews.nodes.filter((r) => r.submittedAt).map((r) => ({ author: r.author, at: r.submittedAt! })),
    ];
    const mine = events.filter((e) => e.author?.login === login).map((e) => e.at).sort();
    if (!mine.length) continue;
    const myLastAt = mine.at(-1)!;
    const latest = new Map<string, string>();
    for (const e of events) {
      if (isBot(e.author) || e.author!.login === login || e.at <= myLastAt) continue;
      if ((latest.get(e.author!.login) ?? "") < e.at) latest.set(e.author!.login, e.at);
    }
    const others: Activity[] = [...latest].map(([who, at]) => ({ login: who, at })).sort((a, b) => b.at.localeCompare(a.at));
    out.push({ pr: summaryOf(node), myLastAt, others });
  }
  return out.sort((a, b) => b.pr.updatedAt.localeCompare(a.pr.updatedAt));
}

/**
 * Open PRs waiting on the viewer, grouped by who was asked: the viewer directly, or each of the viewer's teams.
 * A PR requested from several of the viewer's teams appears under each of them.
 */
export const reviewRequests = cached(30_000, async (): Promise<PrGroup[]> => {
  const [login, teams, nodes] = await Promise.all([viewer(), myTeams(), searchReviewRequests()]);
  const groups = new Map<string, PrGroup>();
  const group = (key: string, name: string) => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, name, prs: [] }));
    return { add: (pr: PrSummary) => void (g.prs.some((p) => p.key === pr.key) || g.prs.push(pr)) };
  };
  for (const node of nodes) {
    const pr = summaryOf(node);
    let placed = false;
    for (const { requestedReviewer: r } of node.reviewRequests.nodes) {
      if (!r) continue;
      if (r.__typename === "User" && "login" in r && r.login === login) {
        group(DIRECT_GROUP, "Requested from you").add(pr);
        placed = true;
      } else if (r.__typename === "Team" && "slug" in r) {
        const key = `${r.organization.login}/${r.slug}`;
        pr.requestedTeams.push(key);
        if (teams.has(key)) {
          group(key, teams.get(key)!).add(pr);
          placed = true;
        }
      }
    }
    // Requested through a team the API did not list (e.g. a parent team): keep it visible rather than drop it.
    if (!placed) group("other", "Other").add(pr);
  }
  for (const g of groups.values()) g.prs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const order = (g: PrGroup) => (g.key === DIRECT_GROUP ? 0 : g.key === "other" ? 2 : 1);
  return [...groups.values()].sort((a, b) => order(a) - order(b) || b.prs.length - a.prs.length || a.name.localeCompare(b.name));
});

const PR_FIELDS = "number,title,body,url,author,baseRefName,headRefName,baseRefOid,headRefOid,additions,deletions,changedFiles,isDraft,createdAt,files,labels,commits";

type PrViewJson = {
  number: number;
  title: string;
  body: string;
  url: string;
  author: { login: string };
  baseRefName: string;
  headRefName: string;
  baseRefOid: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  isDraft: boolean;
  createdAt: string;
  files: { path: string; additions: number; deletions: number }[];
  labels: { name: string }[];
  commits: { messageHeadline: string }[];
};

// Details are kept until the background poll sees the PR's head or updatedAt move (see prStore), with a long TTL
// as a backstop, so switching between PRs does not refetch them.
const detailsCache = new Map<string, { at: number; data: Promise<PrDetails> }>();
const DETAILS_TTL = 30 * 60_000;

export function forgetDetails(repo: string, number: number) {
  detailsCache.delete(`${repo}#${number}`);
}

export function prDetails(repo: string, number: number, force = false): Promise<PrDetails> {
  const key = `${repo}#${number}`;
  const hit = detailsCache.get(key);
  if (!force && hit && Date.now() - hit.at < DETAILS_TTL) return hit.data;
  const data = (async () => {
    const [view, patch] = await Promise.all([
      ghJson<PrViewJson>(["pr", "view", String(number), "-R", repo, "--json", PR_FIELDS]),
      gh(["pr", "diff", String(number), "-R", repo, "--color=never"]),
    ]);
    const baseSha = await mergeBase(repo, view.baseRefOid, view.headRefOid);
    return {
      key,
      repo,
      number: view.number,
      title: view.title,
      body: view.body,
      url: view.url,
      author: view.author.login,
      baseRef: view.baseRefName,
      headRef: view.headRefName,
      baseSha,
      headSha: view.headRefOid,
      additions: view.additions,
      deletions: view.deletions,
      changedFiles: view.changedFiles,
      draft: view.isDraft,
      createdAt: view.createdAt,
      files: view.files,
      labels: view.labels.map((l) => l.name),
      commits: view.commits.map((c) => c.messageHeadline),
      patch,
    } satisfies PrDetails;
  })();
  detailsCache.set(key, { at: Date.now(), data });
  data.catch(() => detailsCache.delete(key));
  return data;
}

const DISCUSSION_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewDecision
      latestOpinionatedReviews(first: 50) { nodes { state submittedAt url author { login avatarUrl } } }
      reviewRequests(first: 30) { nodes { requestedReviewer { __typename ... on Team { name } ... on User { login } } } }
      reviews(first: 100) { nodes { id state body submittedAt url author { login avatarUrl } } }
      comments(first: 100) { nodes { id body createdAt url author { login avatarUrl } } }
      reviewThreads(first: 100) {
        nodes {
          id isResolved isOutdated path line startLine originalLine diffSide
          comments(first: 50) { nodes { id body createdAt url author { login avatarUrl } } }
        }
      }
    }
  }
}`;

type Author = { login: string; avatarUrl?: string } | null;
type CommentNode = { id: string; body: string; createdAt: string; url: string; author: Author };
type DiscussionJson = {
  data: {
    repository: {
      pullRequest: {
        reviewDecision: PrDiscussion["decision"] | null;
        latestOpinionatedReviews: { nodes: { state: ReviewVerdict; submittedAt: string; url: string; author: Author }[] };
        reviewRequests: { nodes: { requestedReviewer: { __typename: string; name?: string; login?: string } | null }[] };
        reviews: { nodes: { id: string; state: ReviewVerdict; body: string; submittedAt: string | null; url: string; author: Author }[] };
        comments: { nodes: CommentNode[] };
        reviewThreads: {
          nodes: {
            id: string;
            isResolved: boolean;
            isOutdated: boolean;
            path: string;
            line: number | null;
            startLine: number | null;
            originalLine: number | null;
            diffSide: "LEFT" | "RIGHT";
            comments: { nodes: CommentNode[] };
          }[];
        };
      };
    };
  };
};

const person = (a: Author): Person => ({ login: a?.login ?? "ghost", avatar: a?.avatarUrl });
const comment = (c: CommentNode): PrComment => ({ id: c.id, author: person(c.author), body: c.body, createdAt: c.createdAt, url: c.url });

const discussionCache = new Map<string, { at: number; data: Promise<PrDiscussion> }>();

/** Approvals, general comments and inline review threads. Cached briefly: they change often. */
export function prDiscussion(repo: string, number: number, force = false): Promise<PrDiscussion> {
  const key = `${repo}#${number}`;
  const hit = discussionCache.get(key);
  if (!force && hit && Date.now() - hit.at < 30_000) return hit.data;
  const [owner, name] = repo.split("/");
  const data = (async () => {
    const res = await ghJson<DiscussionJson>([
      "api", "graphql", "-f", `query=${DISCUSSION_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${number}`,
    ]);
    const pr = res.data.repository.pullRequest;
    const timeline: PrDiscussion["timeline"] = [
      ...pr.comments.nodes.map((c) => ({ kind: "comment" as const, ...comment(c) })),
      // Reviews that only carry inline comments have no body; approvals and change requests are shown even without one.
      ...pr.reviews.nodes
        .filter((r) => r.submittedAt && (r.body.trim() || r.state === "APPROVED" || r.state === "CHANGES_REQUESTED"))
        .map((r) => ({ kind: "review" as const, state: r.state, id: r.id, author: person(r.author), body: r.body, createdAt: r.submittedAt!, url: r.url })),
    ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return {
      decision: pr.reviewDecision ?? undefined,
      verdicts: pr.latestOpinionatedReviews.nodes.map((r) => ({ author: person(r.author), state: r.state, at: r.submittedAt, url: r.url })),
      pending: pr.reviewRequests.nodes.flatMap(({ requestedReviewer: r }) => (r ? [r.name ?? r.login ?? "?"] : [])),
      timeline,
      threads: pr.reviewThreads.nodes.map((t) => ({
        id: t.id,
        path: t.path,
        line: t.line ?? undefined,
        startLine: t.startLine ?? undefined,
        originalLine: t.originalLine ?? undefined,
        side: t.diffSide,
        resolved: t.isResolved,
        outdated: t.isOutdated || t.line === null,
        comments: t.comments.nodes.map(comment),
      })),
    } satisfies PrDiscussion;
  })();
  discussionCache.set(key, { at: Date.now(), data });
  data.catch(() => discussionCache.delete(key));
  return data;
}

/**
 * The commit a PR's diff is taken against: the merge base of base and head, as GitHub computes "Files changed".
 * The base branch's tip has moved on since the PR branched, so its files would not line up with the diff.
 */
async function mergeBase(repo: string, base: string, head: string): Promise<string> {
  try {
    const sha = (await gh(["api", `repos/${repo}/compare/${base}...${head}`, "--jq", ".merge_base_commit.sha"])).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : base;
  } catch {
    return base;
  }
}

// Contents at a sha never change, so cache them (bounded) for diff expansion and the agent's read_file.
const fileCache = new Map<string, Promise<string | undefined>>();

/** A file's content at a commit. Returns undefined for files that do not exist there (added or deleted files). */
export function fileAt(repo: string, sha: string, path: string): Promise<string | undefined> {
  const key = `${repo}@${sha}:${path}`;
  let hit = fileCache.get(key);
  if (!hit) {
    hit = gh(["api", `repos/${repo}/contents/${encodeURI(path)}?ref=${sha}`, "-H", "Accept: application/vnd.github.raw"]).catch(() => undefined);
    fileCache.set(key, hit);
    if (fileCache.size > 500) fileCache.delete(fileCache.keys().next().value!);
  }
  return hit;
}

/** Splits a unified diff into per-file patches, keyed by the new path (or old path for deletions). */
export function splitPatch(patch: string): Map<string, string> {
  const files = new Map<string, string>();
  const chunks = patch.split(/^(?=diff --git )/m).filter((c) => c.startsWith("diff --git "));
  for (const chunk of chunks) {
    const plus = /^\+\+\+ b\/(.+)$/m.exec(chunk)?.[1];
    const minus = /^--- a\/(.+)$/m.exec(chunk)?.[1];
    const header = /^diff --git a\/(.+?) b\/(.+)$/m.exec(chunk);
    const path = plus ?? minus ?? header?.[2];
    if (path) files.set(path, chunk);
  }
  return files;
}

// ---------------------------------------------------------------------------------------------------------------
// Writing to GitHub: comments, reviews, inline comments, thread replies. Bodies go in as JSON on stdin, never through
// the shell. Merging is deliberately not offered.

/** Runs `gh` with a JSON body on stdin; turns GitHub's error response into a readable message. */
function ghWrite(args: string[], input: unknown): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("gh", [...args, "--input", "-"], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      let message = stderr.trim() || error.message;
      try {
        const body = JSON.parse(stdout) as { message?: string; errors?: ({ message?: string } | string)[] };
        const details = (body.errors ?? []).map((e) => (typeof e === "string" ? e : e.message)).filter(Boolean);
        message = [body.message, ...details].filter(Boolean).join(": ") || message;
      } catch {}
      reject(new Error(message));
    });
    child.stdin!.end(JSON.stringify(input));
  });
}

async function graphqlWrite(query: string, variables: Record<string, unknown>) {
  const out = JSON.parse(await ghWrite(["api", "graphql"], { query, variables })) as { errors?: { message: string }[] };
  if (out.errors?.length) throw new Error(out.errors.map((e) => e.message).join("; "));
}

export async function postComment(repo: string, number: number, body: string) {
  await ghWrite(["api", "-X", "POST", `repos/${repo}/issues/${number}/comments`], { body });
}

export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";

/** A review with a verdict, and the pending inline comments that go out with it (all in one notification). */
export async function postReview(repo: string, number: number, event: ReviewEvent, body: string, headSha: string, comments: InlineComment[] = []) {
  await ghWrite(["api", "-X", "POST", `repos/${repo}/pulls/${number}/reviews`], {
    event,
    commit_id: headSha,
    ...(body ? { body } : {}),
    ...(comments.length
      ? {
          comments: comments.map((c) => ({
            path: c.path,
            body: c.body,
            line: c.line,
            side: c.side,
            ...(c.startLine && c.startLine !== c.line ? { start_line: c.startLine, start_side: c.startSide ?? c.side } : {}),
          })),
        }
      : {}),
  });
}

export type InlineComment = { path: string; line: number; side: "LEFT" | "RIGHT"; startLine?: number; startSide?: "LEFT" | "RIGHT"; body: string };

/** A new review thread on lines of the diff at the PR's current head (GitHub only accepts lines inside the diff). */
export async function postInlineComment(repo: string, number: number, headSha: string, c: InlineComment) {
  await ghWrite(["api", "-X", "POST", `repos/${repo}/pulls/${number}/comments`], {
    body: c.body,
    commit_id: headSha,
    path: c.path,
    line: c.line,
    side: c.side,
    ...(c.startLine && c.startLine !== c.line ? { start_line: c.startLine, start_side: c.startSide ?? c.side } : {}),
  });
}

export async function replyToThread(threadId: string, body: string) {
  await graphqlWrite(
    `mutation($id: ID!, $body: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $id, body: $body }) { comment { id } } }`,
    { id: threadId, body },
  );
}

export async function resolveThread(threadId: string, resolved: boolean) {
  const name = resolved ? "resolveReviewThread" : "unresolveReviewThread";
  await graphqlWrite(`mutation($id: ID!) { ${name}(input: { threadId: $id }) { thread { id } } }`, { id: threadId });
}

type IssueViewJson = {
  number: number;
  title: string;
  body: string;
  url: string;
  state: string;
  createdAt: string;
  updatedAt: string;
  author: { login: string };
  labels: { name: string }[];
  assignees: { login: string }[];
  comments: { id: string; author: { login: string }; body: string; createdAt: string; url: string }[];
};

export async function issueDetails(repo: string, number: number): Promise<IssueDetails> {
  const v = await ghJson<IssueViewJson>([
    "issue", "view", String(number), "-R", repo, "--json", "number,title,body,url,state,createdAt,updatedAt,author,labels,assignees,comments",
  ]);
  return {
    kind: "issue",
    key: `${repo}#${v.number}`,
    repo,
    number: v.number,
    title: v.title,
    url: v.url,
    author: v.author.login,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    labels: v.labels.map((l) => l.name),
    body: v.body,
    state: v.state,
    assignees: v.assignees.map((a) => a.login),
    comments: v.comments.map((c) => ({ id: c.id, author: { login: c.author?.login ?? "ghost" }, body: c.body, createdAt: c.createdAt, url: c.url })),
  };
}
