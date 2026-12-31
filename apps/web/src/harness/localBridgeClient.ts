export interface BridgeHealth {
  readonly ok: boolean;
  readonly version: string;
  readonly port: number;
  readonly gitVersion: string | null;
  readonly tsAvailable: boolean;
  readonly lspBinaries: Readonly<Record<string, string>>;
  readonly sqlCapabilities?: {
    readonly postgres: boolean;
    readonly mysql: boolean;
    readonly sqlite: boolean;
    readonly authRequired: boolean;
  };
}

export interface BridgeGitFileEntry {
  readonly path: string;
  readonly oldPath: string | null;
  readonly indexStatus: string;
  readonly worktreeStatus: string;
}

export interface BridgeGitBranch {
  readonly name: string;
  readonly refname: string;
  readonly sha: string;
  readonly upstream?: string | null;
  readonly remoteName?: string | null;
  readonly ahead?: number;
  readonly behind?: number;
  readonly isCurrent: boolean;
  readonly isRemote: boolean;
  readonly date: string | null;
  readonly subject: string;
  readonly worktreePath?: string | null;
}

export interface BridgeGitTag {
  readonly name: string;
  readonly refname: string;
  readonly sha: string;
  readonly date: string | null;
  readonly subject: string;
}

export interface BridgeGitRemote {
  readonly name: string;
  readonly fetchUrl: string;
  readonly pushUrl: string;
}

export interface BridgeGitStash {
  readonly index: number;
  readonly ref: string;
  readonly sha: string;
  readonly date: string;
  readonly message: string;
}

export interface BridgeGitWorktree {
  readonly path: string;
  readonly branch: string | null;
  readonly sha: string | null;
  readonly isMain: boolean;
  readonly bare: boolean;
}

export interface BridgeGitOverview {
  readonly ok: true;
  readonly isRepo: boolean;
  readonly missingDir?: boolean;
  readonly path?: string;
  readonly repoRoot?: string;
  readonly status?: {
    readonly branch: string | null;
    readonly oid: string | null;
    readonly upstream: string | null;
    readonly ahead: number;
    readonly behind: number;
    readonly staged: readonly BridgeGitFileEntry[];
    readonly unstaged: readonly BridgeGitFileEntry[];
    readonly untracked: readonly BridgeGitFileEntry[];
    readonly conflicted: readonly BridgeGitFileEntry[];
  };
  readonly operations?: {
    readonly mergeInProgress: boolean;
    readonly rebaseInProgress: boolean;
    readonly cherryPickInProgress: boolean;
  };
  readonly branches?: {
    readonly local: readonly BridgeGitBranch[];
    readonly remote: readonly BridgeGitBranch[];
  };
  readonly tags?: readonly BridgeGitTag[];
  readonly remotes?: readonly BridgeGitRemote[];
  readonly stashes?: readonly BridgeGitStash[];
  readonly worktrees?: readonly BridgeGitWorktree[];
}

export interface BridgeGitRefBadge {
  readonly kind: "head" | "local" | "remote" | "tag";
  readonly name: string;
  readonly isCurrent: boolean;
}

export interface BridgeGitCommit {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly authorName: string;
  readonly authorEmail: string;
  readonly authoredAt: string;
  readonly committedAt: string;
  readonly refs: readonly BridgeGitRefBadge[];
  readonly subject: string;
}

export interface BridgeGitGraphResult {
  readonly ok: true;
  readonly commits: readonly BridgeGitCommit[];
  readonly hasMore: boolean;
}

export interface BridgeGitCommitFile {
  readonly path: string;
  readonly oldPath: string | null;
  readonly status: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface BridgeGitCommitDetail {
  readonly ok: true;
  readonly commit: BridgeGitCommit & {
    readonly committerName: string;
    readonly body: string;
    readonly files: readonly BridgeGitCommitFile[];
  };
}

export interface BridgeGitDiffResult {
  readonly ok: true;
  readonly diff: string;
  readonly oldContents?: string | undefined;
  readonly newContents?: string | undefined;
}

export interface BridgeGitActionResult {
  readonly ok: boolean;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly error?: string;
}

export interface BridgeLspLocation {
  readonly path: string;
  readonly relativePath: string | null;
  readonly line: number;
  readonly column: number;
  readonly preview: string;
  readonly isExternal: boolean;
  readonly kind: string | null;
  readonly name: string | null;
}

export interface BridgeLspDefinitionResult {
  readonly ok: true;
  readonly engine: string;
  readonly locations: readonly BridgeLspLocation[];
  readonly hint?: string;
}

export interface BridgeLspHoverResult {
  readonly ok: true;
  readonly engine: string;
  readonly hover: {
    readonly signature: string;
    readonly documentation: string;
    readonly kind: string | null;
  } | null;
}

export interface BridgeLspWarmupResult {
  readonly ok: true;
  readonly engine: string;
  readonly status: "ready" | "unavailable";
  readonly cached?: boolean;
}

const LSP_SUPPORTED_EXTENSIONS = [
  ".d.ts",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".go",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".cxx",
  ".hpp",
  ".hxx",
  ".hh",
  ".py",
  ".pyi",
  ".rs",
  ".php",
  ".rb",
  ".java",
  ".lua",
  ".sh",
  ".bash",
];

function lspExtGroup(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".d.ts")) return "ts";
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = lower.slice(dot);
  if (!LSP_SUPPORTED_EXTENSIONS.includes(ext)) return null;
  if (
    ext === ".ts" ||
    ext === ".tsx" ||
    ext === ".mts" ||
    ext === ".cts" ||
    ext === ".js" ||
    ext === ".jsx" ||
    ext === ".mjs" ||
    ext === ".cjs"
  ) {
    return "ts";
  }
  if (
    ext === ".c" ||
    ext === ".h" ||
    ext === ".cc" ||
    ext === ".cpp" ||
    ext === ".cxx" ||
    ext === ".hpp" ||
    ext === ".hxx" ||
    ext === ".hh"
  ) {
    return "clang";
  }
  return ext.slice(1);
}

export function isLspSupportedPath(filePath: string): boolean {
  return lspExtGroup(filePath) !== null;
}

export interface FetchGitGraphInput {
  readonly cwd: string;
  readonly limit?: number;
  readonly skip?: number;
  readonly branch?: string;
  readonly allBranches?: boolean;
  readonly includeCheckpoints?: boolean;
  readonly search?: string;
  readonly author?: string;
  readonly filePath?: string;
}

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:47391";
const BRIDGE_URL_STORAGE_KEY = "t3code:harness-bridge-url";
const HEALTH_CACHE_MS = 15_000;
const WARMUP_CACHE_MS = 5 * 60_000;
const WARMUP_TIMEOUT_MS = 65_000;
const LSP_RESULT_CACHE_MS = 30_000;
const LSP_RESULT_CACHE_MAX = 150;
const GIT_CACHE_MAX = 40;

let cachedHealth: { readonly value: BridgeHealth | null; readonly expiresAt: number } | null = null;
let inflightHealth: Promise<BridgeHealth | null> | null = null;
const gitOverviewCache = new Map<string, BridgeGitOverview>();
const gitGraphCache = new Map<string, BridgeGitGraphResult>();
const inflightGitOverview = new Map<string, Promise<BridgeGitOverview>>();
const inflightGitGraph = new Map<string, Promise<BridgeGitGraphResult>>();
const warmedLspCache = new Map<
  string,
  { readonly result: BridgeLspWarmupResult; readonly expiresAt: number }
>();
const inflightWarmups = new Map<
  string,
  { readonly content: string | undefined; readonly promise: Promise<BridgeLspWarmupResult | null> }
>();
const definitionCache = new Map<
  string,
  { readonly value: BridgeLspDefinitionResult; readonly expiresAt: number }
>();
const hoverCache = new Map<
  string,
  { readonly value: BridgeLspHoverResult; readonly expiresAt: number }
>();

function readLruCache<T>(
  cache: Map<string, { readonly value: T; readonly expiresAt: number }>,
  key: string,
): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function writeLruCache<T>(
  cache: Map<string, { readonly value: T; readonly expiresAt: number }>,
  key: string,
  value: T,
): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + LSP_RESULT_CACHE_MS });
  while (cache.size > LSP_RESULT_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function lspLookupCacheKey(input: {
  readonly cwd: string;
  readonly filePath: string;
  readonly line: number;
  readonly character: number;
  readonly content?: string | undefined;
}): string | null {
  // Unsaved buffers have no revision ID. A same-length edit can change the symbol at the cursor.
  if (input.content !== undefined) return null;
  return `${input.cwd}|${input.filePath}|${input.line}|${input.character}`;
}

export function isLspWarmCached(cwd: string, filePath: string): boolean {
  const group = lspExtGroup(filePath);
  if (!group) return false;
  const now = Date.now();
  const groupEntry = warmedLspCache.get(`${cwd}|group:${group}`);
  if (groupEntry && groupEntry.expiresAt > now && groupEntry.result.status === "ready") {
    return true;
  }
  const fileEntry = warmedLspCache.get(`${cwd}|${filePath}`);
  return Boolean(fileEntry && fileEntry.expiresAt > now && fileEntry.result.status === "ready");
}

export function getBridgeBaseUrl(): string {
  try {
    const custom = localStorage.getItem(BRIDGE_URL_STORAGE_KEY);
    if (custom && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(custom)) {
      return custom.replace(/\/$/, "");
    }
  } catch {
    // Ignore storage access errors.
  }
  return DEFAULT_BRIDGE_URL;
}

function writeBoundedMap<T>(map: Map<string, T>, key: string, value: T, max: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function gitGraphCacheKey(input: FetchGitGraphInput): string {
  return [
    input.cwd,
    input.branch ?? "",
    input.allBranches === false ? "0" : "1",
    input.includeCheckpoints ? "1" : "0",
    input.search ?? "",
    input.author ?? "",
    input.filePath ?? "",
    String(input.limit ?? 150),
    String(input.skip ?? 0),
  ].join("|");
}

function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export function getCachedBridgeHealth(): BridgeHealth | null {
  if (cachedHealth && cachedHealth.expiresAt > Date.now()) {
    return cachedHealth.value;
  }
  return null;
}

export function getCachedGitOverview(cwd: string): BridgeGitOverview | null {
  return gitOverviewCache.get(cwd) ?? null;
}

export function getCachedGitGraph(input: FetchGitGraphInput): BridgeGitGraphResult | null {
  return gitGraphCache.get(gitGraphCacheKey(input)) ?? null;
}

export function invalidateGitCache(cwd?: string): void {
  if (!cwd) {
    gitOverviewCache.clear();
    gitGraphCache.clear();
    return;
  }
  gitOverviewCache.delete(cwd);
  const prefix = `${cwd}|`;
  for (const key of gitGraphCache.keys()) {
    if (key.startsWith(prefix)) {
      gitGraphCache.delete(key);
    }
  }
}

export function resetBridgeHealthCache(): void {
  cachedHealth = null;
  inflightHealth = null;
}

export async function checkBridgeHealth(force = false): Promise<BridgeHealth | null> {
  if (!force && cachedHealth && cachedHealth.expiresAt > Date.now()) {
    return cachedHealth.value;
  }
  if (inflightHealth) return inflightHealth;
  const request = fetchBridgeHealth();
  inflightHealth = request;
  try {
    const value = await request;
    if (inflightHealth === request) {
      cachedHealth = { value, expiresAt: Date.now() + (value ? HEALTH_CACHE_MS : 4000) };
    }
    return value;
  } finally {
    if (inflightHealth === request) inflightHealth = null;
  }
}

async function fetchBridgeHealth(): Promise<BridgeHealth | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${getBridgeBaseUrl()}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as BridgeHealth;
    return data?.ok ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function postBridge<T>(
  route: string,
  body: Record<string, unknown>,
  timeoutMs = 20_000,
  signal?: AbortSignal,
) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new Error(`Local bridge request timed out after ${Math.round(timeoutMs / 1000)}s (${route})`),
    );
  }, timeoutMs);
  const onExternalAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new DOMException("Aborted", "AbortError");
    }
    signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  try {
    const res = await fetch(`${getBridgeBaseUrl()}${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-T3-Harness": "1",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = (await res.json()) as T & { ok?: boolean; error?: string };
    if (!res.ok) {
      throw new Error(data?.error || `Bridge request failed (${res.status})`);
    }
    return data;
  } catch (err) {
    if (timedOut) {
      throw new Error(
        `Local bridge timed out after ${Math.round(timeoutMs / 1000)}s (${route}). Try again or check if the repository is busy.`,
        { cause: err },
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onExternalAbort);
  }
}

async function mutateGit<T extends { readonly cwd: string }>(
  route: string,
  input: T,
  timeoutMs?: number,
) {
  const result = await postBridge<BridgeGitActionResult>(route, input, timeoutMs);
  invalidateGitCache(input.cwd);
  return result;
}

export const gitInit = (input: { readonly cwd: string }) => mutateGit("/api/git/init", input);

export function fetchGitOverview(cwd: string, signal?: AbortSignal): Promise<BridgeGitOverview> {
  let shared = inflightGitOverview.get(cwd);
  if (!shared) {
    shared = postBridge<BridgeGitOverview>("/api/git/overview", { cwd }, 30_000)
      .then((data) => {
        writeBoundedMap(gitOverviewCache, cwd, data, GIT_CACHE_MAX);
        return data;
      })
      .finally(() => {
        inflightGitOverview.delete(cwd);
      });
    inflightGitOverview.set(cwd, shared);
  }
  return awaitWithAbort(shared, signal);
}

export function fetchGitGraph(
  input: FetchGitGraphInput,
  signal?: AbortSignal,
): Promise<BridgeGitGraphResult> {
  const key = gitGraphCacheKey(input);
  let shared = inflightGitGraph.get(key);
  if (!shared) {
    shared = postBridge<BridgeGitGraphResult>("/api/git/graph", { ...input }, 30_000)
      .then((data) => {
        writeBoundedMap(gitGraphCache, key, data, GIT_CACHE_MAX);
        return data;
      })
      .finally(() => {
        inflightGitGraph.delete(key);
      });
    inflightGitGraph.set(key, shared);
  }
  return awaitWithAbort(shared, signal);
}

export const fetchGitCommitDetail = (cwd: string, sha: string) =>
  postBridge<BridgeGitCommitDetail>("/api/git/commit-detail", { cwd, sha });

export const fetchGitDiff = (input: {
  readonly cwd: string;
  readonly mode: "staged" | "unstaged" | "untracked" | "commit" | "stash";
  readonly sha?: string;
  readonly filePath?: string;
  readonly oldPath?: string | null;
  readonly stashRef?: string;
}) => postBridge<BridgeGitDiffResult>("/api/git/diff", input);

export const gitStage = (input: {
  readonly cwd: string;
  readonly paths?: readonly string[];
  readonly all?: boolean;
}) => mutateGit("/api/git/stage", input);

export const gitUnstage = (input: {
  readonly cwd: string;
  readonly paths?: readonly string[];
  readonly all?: boolean;
}) => mutateGit("/api/git/unstage", input);

export const gitDiscard = (input: {
  readonly cwd: string;
  readonly paths: readonly string[];
  readonly untracked?: boolean;
}) => mutateGit("/api/git/discard", input);

export const gitCommit = (input: {
  readonly cwd: string;
  readonly message: string;
  readonly amend?: boolean;
}) => mutateGit("/api/git/commit", input);

export const gitFetch = (input: {
  readonly cwd: string;
  readonly remote?: string;
  readonly prune?: boolean;
}) => mutateGit("/api/git/fetch", input, 60_000);

export const gitPull = (input: { readonly cwd: string; readonly rebase?: boolean }) =>
  mutateGit("/api/git/pull", input, 60_000);

export const gitPush = (input: {
  readonly cwd: string;
  readonly remote?: string;
  readonly branch?: string;
  readonly setUpstream?: boolean;
  readonly forceWithLease?: boolean;
}) => mutateGit("/api/git/push", input, 60_000);

export const gitCheckout = (input: {
  readonly cwd: string;
  readonly target: string;
  readonly createBranch?: string;
}) => mutateGit("/api/git/checkout", input);

export const gitBranchAction = (input: {
  readonly cwd: string;
  readonly action: "create" | "delete" | "rename";
  readonly name: string;
  readonly startPoint?: string;
  readonly newName?: string;
  readonly force?: boolean;
}) => mutateGit("/api/git/branch", input);

export const gitMerge = (input: {
  readonly cwd: string;
  readonly ref?: string;
  readonly noFf?: boolean;
  readonly abort?: boolean;
}) => mutateGit("/api/git/merge", input);

export const gitRebase = (input: {
  readonly cwd: string;
  readonly onto?: string;
  readonly action?: "start" | "abort" | "continue";
}) => mutateGit("/api/git/rebase", input);

export const gitCherryPick = (input: {
  readonly cwd: string;
  readonly sha?: string;
  readonly abort?: boolean;
}) => mutateGit("/api/git/cherry-pick", input);

export const gitRevert = (input: { readonly cwd: string; readonly sha: string }) =>
  mutateGit("/api/git/revert", input);

export const gitReset = (input: {
  readonly cwd: string;
  readonly sha: string;
  readonly mode: "soft" | "mixed" | "hard";
}) => mutateGit("/api/git/reset", input);

export const gitStash = (input: {
  readonly cwd: string;
  readonly action: "push" | "apply" | "pop" | "drop";
  readonly message?: string;
  readonly includeUntracked?: boolean;
  readonly ref?: string;
}) => mutateGit("/api/git/stash", input);

export const gitTag = (input: {
  readonly cwd: string;
  readonly action: "create" | "delete";
  readonly name: string;
  readonly sha?: string;
  readonly message?: string;
}) => mutateGit("/api/git/tag", input);

export async function warmupLsp(input: {
  readonly cwd: string;
  readonly filePath: string;
  readonly content?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<BridgeLspWarmupResult | null> {
  const group = lspExtGroup(input.filePath);
  if (!group) return null;
  const fileKey = `${input.cwd}|${input.filePath}`;
  const groupKey = `${input.cwd}|group:${group}`;
  if (input.content === undefined) {
    const cached = warmedLspCache.get(fileKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  }
  const existing = inflightWarmups.get(fileKey);
  if (existing && existing.content === input.content) {
    return awaitWithAbort(existing.promise, input.signal).catch(() => null);
  }
  const promise = (async () => {
    try {
      const health = await checkBridgeHealth();
      if (!health) return null;
      const body: Record<string, unknown> = {
        cwd: input.cwd,
        filePath: input.filePath,
        ...(input.content !== undefined ? { content: input.content } : {}),
      };
      // Detach bridge warmup from caller abort so fast file switches still finish warming cache.
      const result = await postBridge<BridgeLspWarmupResult>(
        "/api/lsp/warmup",
        body,
        WARMUP_TIMEOUT_MS,
      );
      if (result.status === "ready") {
        const entry = { result, expiresAt: Date.now() + WARMUP_CACHE_MS };
        writeBoundedMap(warmedLspCache, fileKey, entry, LSP_RESULT_CACHE_MAX);
        writeBoundedMap(warmedLspCache, groupKey, entry, LSP_RESULT_CACHE_MAX);
      } else {
        writeBoundedMap(
          warmedLspCache,
          fileKey,
          { result, expiresAt: Date.now() + WARMUP_CACHE_MS },
          LSP_RESULT_CACHE_MAX,
        );
      }
      return result;
    } catch {
      return null;
    }
  })().finally(() => {
    if (inflightWarmups.get(fileKey)?.promise === promise) inflightWarmups.delete(fileKey);
  });
  inflightWarmups.set(fileKey, { content: input.content, promise });
  return awaitWithAbort(promise, input.signal).catch(() => null);
}

export async function fetchLspDefinition(input: {
  readonly cwd: string;
  readonly filePath: string;
  readonly line: number;
  readonly character: number;
  readonly content?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<BridgeLspDefinitionResult | null> {
  const cacheKey = lspLookupCacheKey(input);
  const cached = cacheKey === null ? undefined : readLruCache(definitionCache, cacheKey);
  if (cached) return cached;
  const health = await checkBridgeHealth();
  if (!health) return null;
  try {
    const body: Record<string, unknown> = {
      cwd: input.cwd,
      filePath: input.filePath,
      line: input.line,
      character: input.character,
      ...(input.content !== undefined ? { content: input.content } : {}),
    };
    const result = await postBridge<BridgeLspDefinitionResult>(
      "/api/lsp/definition",
      body,
      25_000,
      input.signal,
    );
    if (result.engine !== "none") {
      const group = lspExtGroup(input.filePath);
      if (group) {
        writeBoundedMap(
          warmedLspCache,
          `${input.cwd}|group:${group}`,
          {
            result: { ok: true, engine: result.engine, status: "ready", cached: true },
            expiresAt: Date.now() + WARMUP_CACHE_MS,
          },
          LSP_RESULT_CACHE_MAX,
        );
      }
      if (cacheKey !== null) writeLruCache(definitionCache, cacheKey, result);
    }
    return result;
  } catch {
    return null;
  }
}

export async function fetchLspHover(input: {
  readonly cwd: string;
  readonly filePath: string;
  readonly line: number;
  readonly character: number;
  readonly content?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<BridgeLspHoverResult | null> {
  const cacheKey = lspLookupCacheKey(input);
  const cached = cacheKey === null ? undefined : readLruCache(hoverCache, cacheKey);
  if (cached) return cached;
  const health = await checkBridgeHealth();
  if (!health) return null;
  try {
    const body: Record<string, unknown> = {
      cwd: input.cwd,
      filePath: input.filePath,
      line: input.line,
      character: input.character,
      ...(input.content !== undefined ? { content: input.content } : {}),
    };
    const result = await postBridge<BridgeLspHoverResult>(
      "/api/lsp/hover",
      body,
      10_000,
      input.signal,
    );
    if (result.engine !== "none" && cacheKey !== null) {
      writeLruCache(hoverCache, cacheKey, result);
    }
    return result;
  } catch {
    return null;
  }
}
