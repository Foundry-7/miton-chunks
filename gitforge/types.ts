export type ForgeHost = 'github' | 'gitlab' | 'bitbucket' | 'gitea' | 'forgejo' | 'gerrit';

export interface ForgeIdentity {
  readonly login: string;
  readonly name: string | null;
  readonly avatarUrl: string | null;
}

export interface ForgeRepo {
  readonly host: ForgeHost;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  readonly url: string;
  readonly avatarUrl: string | null;
  readonly defaultBranch: string;
}

export type PrState = 'open' | 'closed' | 'merged' | 'draft';

export type IssueState = 'open' | 'closed';

export type CheckStatus =
  'queued' | 'in_progress' | 'success' | 'failure' | 'cancelled' | 'skipped';

export interface ForgePR {
  readonly number: number;
  readonly title: string;
  readonly state: PrState;
  readonly author: ForgeIdentity;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly url: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly commentCount: number;
  readonly reviewCount: number;
  readonly labels: readonly string[];
  readonly draft: boolean;
}

export interface ForgePRDetail extends ForgePR {
  readonly body: string | null;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly mergeable: boolean | null;
  readonly checks: readonly CheckRun[];
}

export type ForgeFileStatus = 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'unchanged';

export interface ForgePRFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: ForgeFileStatus;
  readonly additions: number;
  readonly deletions: number;
  /** Unified patch body, or null when the file is binary / omitted by the host. */
  readonly patch: string | null;
  readonly truncated: boolean;
  readonly binary: boolean;
}

export interface ForgeIssue {
  readonly number: number;
  readonly title: string;
  readonly state: IssueState;
  readonly author: ForgeIdentity;
  readonly url: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly commentCount: number;
  readonly labels: readonly string[];
  readonly isBug: boolean;
}

export interface ForgeIssueDetail extends ForgeIssue {
  readonly body: string | null;
}

/**
 * Host capabilities that a forge adapter may not implement yet (ADR-0304).
 * `reviewRequestChanges` is per-verb truth: GitLab has no request-changes API,
 * so the verb is refused there while the rest of the review flow stands
 * (ADR-0311). Never advertise a capability the forge cannot honour.
 * `issueCreate` / `repoCreate` (ADR-0320) are the creation verbs: Bitbucket
 * Server has no repository issue tracker (Jira owns issues), so `issueCreate`
 * is refused there by name while `repoCreate` stands.
 */
export type ForgeCapability =
  | 'comments'
  | 'reviewThreads'
  | 'reviewSubmission'
  | 'reviewRequestChanges'
  | 'reviewResolution'
  | 'issueCreate'
  | 'issueMutations'
  | 'repoCreate';

/** ADR-0320 — a new issue on a repository. */
export interface ForgeIssueInput {
  readonly title: string;
  readonly body?: string;
}

/**
 * ADR-0320 — a new repository. `owner` is the destination namespace in the
 * host's own vocabulary (GitHub user or organisation, GitLab namespace,
 * Bitbucket Cloud workspace, Bitbucket Server project key); omitted, the
 * connected account's own space. Bitbucket Server has no per-account space —
 * its create refuses honestly without a project key. `private` defaults to
 * true: a repository created from the app starts private.
 */
export interface ForgeRepoInput {
  readonly name: string;
  readonly owner?: string;
  readonly description?: string;
  readonly private?: boolean;
}

/**
 * Whether a conversation number refers to an issue or a pull/merge request.
 * GitHub shares one number space for both; GitLab and Bitbucket do not
 * (ADR-0311) — without the target those forges cannot say which conversation
 * a number means. Adapters that do not need it ignore it.
 */
export type ForgeConversationTarget = 'issue' | 'pullRequest';

/** One conversation or review comment, normalised across forges. */
export interface ForgeComment {
  readonly id: string;
  readonly author: ForgeIdentity;
  readonly body: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Review comments only: the comment this one answers, when it is a reply. */
  readonly inReplyToId: string | null;
  readonly url: string | null;
}

/** One inline review thread: a root comment, its replies, and the diff anchor. */
export interface ForgeReviewThread {
  readonly id: string;
  readonly path: string;
  readonly line: number | null;
  readonly side: 'LEFT' | 'RIGHT' | null;
  readonly diffHunk: string | null;
  readonly comments: readonly ForgeComment[];
  /**
   * ADR-0307 — forge-side resolution truth. `null` when the forge cannot say
   * (REST-only view, or the resolution capability is unsupported). Never
   * defaulted to `false`: unknown is not open.
   */
  readonly isResolved: boolean | null;
  /**
   * ADR-0307 / ADR-0311 — the forge-opaque handle resolution writes need.
   * Per forge: the GitHub GraphQL thread node id, GitLab
   * `mergeRequestIid:discussionId`, Bitbucket `pullRequestId:commentId`.
   * `null` when unavailable; resolution then refuses honestly instead of
   * pretending.
   */
  readonly resolutionNodeId: string | null;
}

/** Review submission verbs (ADR-0307). */
export type ForgeReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';

/** Submitted-review states a pull request review can read back as. */
export type ForgeReviewState = ForgeReviewEvent | 'DISMISSED';

/** One submitted review on a pull request. */
export interface ForgeReview {
  readonly id: string;
  readonly event: ForgeReviewState;
  readonly body: string | null;
  /**
   * When the host timestamped the verdict; `0` when the forge cannot say
   * (GitLab exposes approval state without history — ADR-0311). The UI omits
   * the time rather than guessing.
   */
  readonly submittedAt: number;
  readonly author: ForgeIdentity;
}

/** A new thread anchored to a diff line (ADR-0307). */
export interface ForgeReviewThreadInput {
  readonly path: string;
  readonly side: 'LEFT' | 'RIGHT';
  readonly line: number;
  readonly body: string;
  /** Step 63.1 — first line of a multi-line range, on the same side. */
  readonly startLine?: number;
}

/**
 * Step 63.1 — review submission. `comments` batches inline comments into the
 * same review (GitHub). Forges that cannot batch refuse rather than dropping them.
 */
export interface ForgeReviewSubmitInput {
  readonly event: ForgeReviewEvent;
  readonly body?: string;
  readonly comments?: readonly ForgeReviewThreadInput[];
}

/**
 * A forge that has not implemented a capability yet. Thrown rather than
 * returning an empty list so an absent capability can never be mistaken for
 * "no comments" (ADR-0304).
 */
export class ForgeCapabilityError extends Error {
  readonly host: ForgeHost;

  constructor(host: ForgeHost, capability: string) {
    super(`Not supported on ${host} yet: ${capability}.`);
    this.name = 'ForgeCapabilityError';
    this.host = host;
  }
}

export interface CheckRun {
  readonly id: string;
  readonly name: string;
  readonly status: CheckStatus;
  readonly conclusion: string | null;
  readonly url: string | null;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
}

export interface ForgeBranch {
  readonly name: string;
  readonly isDefault: boolean;
  readonly isCurrent: boolean;
  readonly lastCommitMessage: string | null;
  readonly lastCommitAt: number | null;
}

export interface MergeResult {
  readonly merged: boolean;
  readonly message: string;
  readonly url: string | null;
}

export interface ForgeListOptions {
  readonly state?: 'open' | 'closed' | 'all';
  readonly limit?: number;
  readonly labels?: readonly string[];
}

export interface ForgeStatus {
  readonly connected: boolean;
  readonly host: ForgeHost;
  readonly identity: ForgeIdentity | null;
}

export interface ForgeAdapter {
  readonly host: ForgeHost;
  status(): Promise<ForgeStatus>;
  getRepo(owner: string, repo: string): Promise<ForgeRepo>;
  listPullRequests(
    owner: string,
    repo: string,
    opts?: ForgeListOptions,
  ): Promise<readonly ForgePR[]>;
  getPullRequest(owner: string, repo: string, number: number): Promise<ForgePRDetail>;
  listPullRequestFiles(
    owner: string,
    repo: string,
    number: number,
  ): Promise<readonly ForgePRFile[]>;
  listIssues(owner: string, repo: string, opts?: ForgeListOptions): Promise<readonly ForgeIssue[]>;
  getIssue(owner: string, repo: string, number: number): Promise<ForgeIssueDetail>;
  /**
   * ADR-0320 — create an issue. Capability: `issueCreate`; refused by name
   * on a forge without a repository issue tracker.
   */
  createIssue(owner: string, repo: string, input: ForgeIssueInput): Promise<ForgeIssueDetail>;
  /** ADR-0320 — create a repository. Capability: `repoCreate`. */
  createRepo(input: ForgeRepoInput): Promise<ForgeRepo>;
  listChecks(owner: string, repo: string, ref: string): Promise<readonly CheckRun[]>;
  rerunCheck(owner: string, repo: string, checkRunId: string): Promise<void>;
  mergePullRequest(
    owner: string,
    repo: string,
    number: number,
    method: 'merge' | 'squash' | 'rebase',
  ): Promise<MergeResult>;
  listBranches(owner: string, repo: string): Promise<readonly ForgeBranch[]>;
  /** Whether this forge implements a capability, before a call is attempted. */
  supports(capability: ForgeCapability): boolean;
  listIssueComments(
    owner: string,
    repo: string,
    number: number,
    target?: ForgeConversationTarget,
  ): Promise<readonly ForgeComment[]>;
  listReviewThreads(
    owner: string,
    repo: string,
    number: number,
  ): Promise<readonly ForgeReviewThread[]>;
  createIssueComment(
    owner: string,
    repo: string,
    number: number,
    body: string,
    target?: ForgeConversationTarget,
  ): Promise<ForgeComment>;
  replyToReviewThread(
    owner: string,
    repo: string,
    number: number,
    threadId: string,
    body: string,
  ): Promise<ForgeComment>;
  /**
   * ADR-0307 — start a new thread anchored to a diff line. Capability:
   * `reviewThreads`.
   */
  createReviewComment(
    owner: string,
    repo: string,
    number: number,
    input: ForgeReviewThreadInput,
  ): Promise<ForgeReviewThread>;
  /** ADR-0307 — submitted reviews read side. Capability: `reviewSubmission`. */
  listReviews(owner: string, repo: string, number: number): Promise<readonly ForgeReview[]>;
  /**
   * ADR-0307 — review submission (approve / request changes / comment).
   * Capability: `reviewSubmission`; the `REQUEST_CHANGES` verb additionally
   * requires `reviewRequestChanges` and refuses honestly without it.
   */
  submitReview(
    owner: string,
    repo: string,
    number: number,
    input: ForgeReviewSubmitInput,
  ): Promise<ForgeReview>;
  /**
   * ADR-0307 — thread resolution writes. `threadNodeId` is the thread's
   * `resolutionNodeId`; when that is null the adapter refuses honestly.
   * Capability: `reviewResolution`.
   */
  resolveReviewThread(owner: string, repo: string, threadNodeId: string): Promise<void>;
  unresolveReviewThread(owner: string, repo: string, threadNodeId: string): Promise<void>;
  /** Step 63.4 — close, reopen, or replace labels on an issue/PR. */
  closeIssue?(owner: string, repo: string, number: number): Promise<ForgeIssueDetail>;
  reopenIssue?(owner: string, repo: string, number: number): Promise<ForgeIssueDetail>;
  setIssueLabels?(
    owner: string,
    repo: string,
    number: number,
    labels: readonly string[],
  ): Promise<ForgeIssueDetail>;
}
