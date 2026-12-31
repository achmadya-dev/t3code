export interface BridgeHealth {
  readonly ok: boolean;
  readonly version: string;
  readonly port: number;
  readonly gitVersion: string | null;
  readonly tsAvailable: boolean;
  readonly lspBinaries: Readonly<Record<string, string>>;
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

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:47391";
const BRIDGE_URL_STORAGE_KEY = "t3code:harness-bridge-url";
const HEALTH_CACHE_MS = 15_000;
const WARMUP_CACHE_MS = 5 * 60_000;
const LSP_RESULT_CACHE_MS = 30_000;
const LSP_RESULT_CACHE_MAX = 150;

let cachedHealth: { readonly value: BridgeHealth | null; readonly expiresAt: number } | null = null;
const warmedLspCache = new Map<
  string,
  { readonly result: BridgeLspWarmupResult; readonly expiresAt: number }
>();
const inflightWarmups = new Map<string, Promise<BridgeLspWarmupResult | null>>();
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
}): string {
  const contentSig =
    input.content === undefined
      ? "disk"
      : `${input.content.length}:${input.content.slice(0, 32)}:${input.content.slice(-32)}`;
  return `${input.cwd}|${input.filePath}|${input.line}|${input.character}|${contentSig}`;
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

export function resetBridgeHealthCache(): void {
  cachedHealth = null;
}

export async function checkBridgeHealth(force = false): Promise<BridgeHealth | null> {
  if (!force && cachedHealth && cachedHealth.expiresAt > Date.now()) {
    return cachedHealth.value;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${getBridgeBaseUrl()}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      cachedHealth = { value: null, expiresAt: Date.now() + HEALTH_CACHE_MS };
      return null;
    }
    const data = (await res.json()) as BridgeHealth;
    const value = data?.ok ? data : null;
    cachedHealth = { value, expiresAt: Date.now() + HEALTH_CACHE_MS };
    return value;
  } catch {
    cachedHealth = { value: null, expiresAt: Date.now() + 4000 };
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

export const gitInit = (input: { readonly cwd: string }) =>
  postBridge<BridgeGitActionResult>("/api/git/init", input);

export const fetchGitOverview = (cwd: string, signal?: AbortSignal) =>
  postBridge<BridgeGitOverview>("/api/git/overview", { cwd }, 30_000, signal);

export const fetchGitGraph = (
  input: {
    readonly cwd: string;
    readonly limit?: number;
    readonly skip?: number;
    readonly branch?: string;
    readonly allBranches?: boolean;
    readonly includeCheckpoints?: boolean;
    readonly search?: string;
    readonly author?: string;
    readonly filePath?: string;
  },
  signal?: AbortSignal,
) => postBridge<BridgeGitGraphResult>("/api/git/graph", input, 30_000, signal);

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
}) => postBridge<BridgeGitActionResult>("/api/git/stage", input);

export const gitUnstage = (input: {
  readonly cwd: string;
  readonly paths?: readonly string[];
  readonly all?: boolean;
}) => postBridge<BridgeGitActionResult>("/api/git/unstage", input);

export const gitDiscard = (input: {
  readonly cwd: string;
  readonly paths: readonly string[];
  readonly untracked?: boolean;
}) => postBridge<BridgeGitActionResult>("/api/git/discard", input);

export const gitCommit = (input: {
  readonly cwd: string;
  readonly message: string;
  readonly amend?: boolean;
}) => postBridge<BridgeGitActionResult>("/api/git/commit", input);

export const gitFetch = (input: {
  readonly cwd: string;
  readonly remote?: string;
  readonly prune?: boolean;
}) => postBridge<BridgeGitActionResult>("/api/git/fetch", input, 60_000);

export const gitPull = (input: { readonly cwd: string; readonly rebase?: boolean }) =>
  postBridge<BridgeGitActionResult>("/api/git/pull", input, 60_000);

export const gitPush = (input: {
  readonly cwd: string;
  readonly remote?: string;
  readonly branch?: string;
  readonly setUpstream?: boolean;
  readonly forceWithLease?: boolean;
}) => postBridge<BridgeGitActionResult>("/api/git/push", input, 60_000);

export const gitCheckout = (input: {
  readonly cwd: string;
  readonly target: string;
  readonly createBranch?: string;
}) => postBridge<BridgeGitActionResult>("/api/git/checkout", input);

export const gitBranchAction = (input: {
  readonly cwd: string;
  readonly action: "create" | "delete" | "rename";
  readonly name: string;
  readonly startPoint?: string;
  readonly newName?: string;
  readonly force?: boolean;
}) => postBridge<BridgeGitActionResult>("/api/git/branch", input);

export const gitMerge = (input: {
  readonly cwd: string;
  readonly ref?: string;
  readonly noFf?: boolean;
  readonly abort?: boolean;
}) => postBridge<BridgeGitActionResult>("/api/git/merge", input);

export const gitRebase = (input: {
  readonly cwd: string;
  readonly onto?: string;
  readonly action?: "start" | "abort" | "continue";
}) => postBridge<BridgeGitActionResult>("/api/git/rebase", input);

export const gitCherryPick = (input: {
  readonly cwd: string;
  readonly sha?: string;
  readonly abort?: boolean;
}) => postBridge<BridgeGitActionResult>("/api/git/cherry-pick", input);

export const gitRevert = (input: { readonly cwd: string; readonly sha: string }) =>
  postBridge<BridgeGitActionResult>("/api/git/revert", input);

export const gitReset = (input: {
  readonly cwd: string;
  readonly sha: string;
  readonly mode: "soft" | "mixed" | "hard";
}) => postBridge<BridgeGitActionResult>("/api/git/reset", input);

export const gitStash = (input: {
  readonly cwd: string;
  readonly action: "push" | "apply" | "pop" | "drop";
  readonly message?: string;
  readonly includeUntracked?: boolean;
  readonly ref?: string;
}) => postBridge<BridgeGitActionResult>("/api/git/stash", input);

export const gitTag = (input: {
  readonly cwd: string;
  readonly action: "create" | "delete";
  readonly name: string;
  readonly sha?: string;
  readonly message?: string;
}) => postBridge<BridgeGitActionResult>("/api/git/tag", input);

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
  if (existing) {
    return existing;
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
      const result = await postBridge<BridgeLspWarmupResult>(
        "/api/lsp/warmup",
        body,
        25_000,
        input.signal,
      );
      if (result.status === "ready") {
        const entry = { result, expiresAt: Date.now() + WARMUP_CACHE_MS };
        warmedLspCache.set(fileKey, entry);
        warmedLspCache.set(groupKey, entry);
      } else {
        warmedLspCache.set(fileKey, { result, expiresAt: Date.now() + WARMUP_CACHE_MS });
      }
      return result;
    } catch {
      return null;
    } finally {
      inflightWarmups.delete(fileKey);
    }
  })();
  inflightWarmups.set(fileKey, promise);
  return promise;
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
  const cached = readLruCache(definitionCache, cacheKey);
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
        warmedLspCache.set(`${input.cwd}|group:${group}`, {
          result: { ok: true, engine: result.engine, status: "ready", cached: true },
          expiresAt: Date.now() + WARMUP_CACHE_MS,
        });
      }
      writeLruCache(definitionCache, cacheKey, result);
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
  const cached = readLruCache(hoverCache, cacheKey);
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
    if (result.engine !== "none") {
      writeLruCache(hoverCache, cacheKey, result);
    }
    return result;
  } catch {
    return null;
  }
}
