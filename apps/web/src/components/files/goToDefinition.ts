export type GoToTarget =
  | { readonly kind: "import-path"; readonly specifier: string }
  | { readonly kind: "symbol"; readonly name: string };

export interface GoToTargetSpan {
  readonly target: GoToTarget;
  readonly startColumn: number;
  readonly endColumn: number;
}

export interface CodeTokenRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface ResolvedCodeToken {
  readonly lineNumber: number;
  readonly column: number;
  readonly target: GoToTarget;
  readonly rects: readonly CodeTokenRect[];
  readonly range: Range;
}

export interface DefinitionMatchInput {
  readonly path: string;
  readonly lineNumber: number;
  readonly lineContent: string;
}

export interface DefinitionCandidate {
  readonly path: string;
  readonly lineNumber: number;
  readonly preview: string;
  readonly score: number;
  readonly isDefinition: boolean;
  readonly isExternal?: boolean | undefined;
}

export interface TsConfigPaths {
  readonly baseUrl?: string | undefined;
  readonly paths: Readonly<Record<string, readonly string[]>>;
}

const KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "def",
  "delete",
  "do",
  "elif",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "fn",
  "for",
  "from",
  "func",
  "function",
  "if",
  "impl",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "match",
  "mod",
  "module",
  "new",
  "null",
  "of",
  "package",
  "private",
  "protected",
  "pub",
  "public",
  "readonly",
  "return",
  "static",
  "struct",
  "super",
  "switch",
  "this",
  "throw",
  "trait",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "use",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

const IMPORT_STRING_PATTERNS = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
  /\b(?:require|import)\s*\(\s*["']([^"']+)["']\s*\)/g,
  /@import\s+["']([^"']+)["']/g,
];

function isIdentChar(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9_$]/.test(char);
}

export function extractGoToTargetSpan(lineText: string, column: number): GoToTargetSpan | null {
  const safeColumn = Math.max(0, Math.min(column, lineText.length));
  for (const pattern of IMPORT_STRING_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null = pattern.exec(lineText);
    while (match !== null) {
      const specifier = match[1];
      if (specifier) {
        const specStart = match.index + match[0].lastIndexOf(specifier);
        const specEnd = specStart + specifier.length;
        if (safeColumn >= specStart - 1 && safeColumn <= specEnd + 1) {
          return {
            target: { kind: "import-path", specifier },
            startColumn: specStart,
            endColumn: specEnd,
          };
        }
      }
      match = pattern.exec(lineText);
    }
  }

  let start = safeColumn;
  let end = safeColumn;
  if (!isIdentChar(lineText[start]) && isIdentChar(lineText[start - 1])) {
    start -= 1;
    end = start;
  }
  if (!isIdentChar(lineText[start])) return null;
  while (start > 0 && isIdentChar(lineText[start - 1])) start -= 1;
  while (end < lineText.length && isIdentChar(lineText[end])) end += 1;
  const name = lineText.slice(start, end);
  if (KEYWORDS.has(name) || /^\d/.test(name)) return null;
  if (name.length < 2 && !/^[A-Z_$]$/.test(name)) return null;
  return {
    target: { kind: "symbol", name },
    startColumn: start,
    endColumn: end,
  };
}

export function extractGoToTarget(lineText: string, column: number): GoToTarget | null {
  return extractGoToTargetSpan(lineText, column)?.target ?? null;
}

export function parseFileImports(sourceText: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  const esImportPattern = /\b(?:import|export)\s+(?:type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
  let match: RegExpExecArray | null = esImportPattern.exec(sourceText);
  while (match !== null) {
    const clause = match[1]?.trim() ?? "";
    const specifier = match[2]?.trim() ?? "";
    if (clause && specifier) {
      const braceStart = clause.indexOf("{");
      const braceEnd = clause.lastIndexOf("}");
      const outside =
        braceStart >= 0
          ? `${clause.slice(0, braceStart)} ${clause.slice(braceEnd + 1)}`.replace(/,/g, " ").trim()
          : clause;
      const starMatch = outside.match(/\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (starMatch?.[1]) {
        map.set(starMatch[1], specifier);
      } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(outside)) {
        map.set(outside, specifier);
      }
      if (braceStart >= 0 && braceEnd > braceStart) {
        const inner = clause.slice(braceStart + 1, braceEnd);
        for (const rawPart of inner.split(",")) {
          const part = rawPart.trim().replace(/^type\s+/, "");
          if (!part) continue;
          const asParts = part.split(/\s+as\s+/);
          const localName = (asParts[1] ?? asParts[0])?.trim();
          if (localName && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(localName)) {
            map.set(localName, specifier);
          }
        }
      }
    }
    match = esImportPattern.exec(sourceText);
  }

  const pyImportPattern = /^\s*from\s+([A-Za-z0-9_.]+)\s+import\s+([^\n#]+)/gm;
  let pyMatch: RegExpExecArray | null = pyImportPattern.exec(sourceText);
  while (pyMatch !== null) {
    const modulePath = pyMatch[1]?.trim();
    const names = pyMatch[2]?.trim();
    if (modulePath && names) {
      const specifier = modulePath.startsWith(".")
        ? modulePath.replace(/\.+/g, (dots) => "../".repeat(Math.max(0, dots.length - 1)) || "./")
        : modulePath.replaceAll(".", "/");
      for (const rawPart of names.split(",")) {
        const part = rawPart.trim();
        const asParts = part.split(/\s+as\s+/);
        const localName = (asParts[1] ?? asParts[0])?.trim();
        if (localName && /^[A-Za-z_][A-Za-z0-9_]*$/.test(localName)) {
          map.set(localName, specifier);
        }
      }
    }
    pyMatch = pyImportPattern.exec(sourceText);
  }
  return map;
}

export function parseTsConfigPaths(tsconfigText: string): TsConfigPaths | null {
  try {
    const stripped = tsconfigText
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/,\s*([}\]])/g, "$1");
    const parsed = JSON.parse(stripped) as {
      compilerOptions?: {
        baseUrl?: unknown;
        paths?: Record<string, unknown>;
      };
    };
    const compiler = parsed?.compilerOptions;
    if (!compiler) return null;
    const baseUrl = typeof compiler.baseUrl === "string" ? compiler.baseUrl : undefined;
    const paths: Record<string, readonly string[]> = {};
    if (compiler.paths && typeof compiler.paths === "object") {
      for (const [pattern, targets] of Object.entries(compiler.paths)) {
        if (Array.isArray(targets)) {
          paths[pattern] = targets.filter((t): t is string => typeof t === "string");
        }
      }
    }
    return { baseUrl, paths };
  } catch {
    return null;
  }
}

function normalizePosixPath(path: string): string {
  const parts = path.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.join("/");
}

function dirnamePosix(path: string): string {
  const normalized = path.replaceAll("\\", "/");
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? "" : normalized.slice(0, idx);
}

function extnamePosix(path: string): string {
  const base = path.split(/[\\/]/).at(-1) ?? "";
  const idx = base.lastIndexOf(".");
  return idx <= 0 ? "" : base.slice(idx);
}

const RESOLVE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".d.ts",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
  ".json",
  ".py",
  ".go",
  ".rs",
  ".php",
];

function expandCandidateBases(base: string): string[] {
  const cleaned = normalizePosixPath(base);
  if (!cleaned) return [];
  const candidates = new Set<string>([cleaned]);
  if (cleaned.endsWith(".js") || cleaned.endsWith(".mjs")) {
    const stem = cleaned.replace(/\.(m?js)$/, "");
    candidates.add(`${stem}.ts`);
    candidates.add(`${stem}.tsx`);
    candidates.add(`${stem}.d.ts`);
  }
  if (!extnamePosix(cleaned)) {
    for (const ext of RESOLVE_EXTENSIONS) {
      candidates.add(`${cleaned}${ext}`);
    }
    for (const idx of ["/index.ts", "/index.tsx", "/index.d.ts", "/index.js", "/index.jsx"]) {
      candidates.add(`${cleaned}${idx}`);
    }
  }
  return [...candidates];
}

export function resolveImportCandidates(
  currentRelativePath: string,
  specifier: string,
  tsPaths?: TsConfigPaths | null,
  tsconfigDir = "",
): readonly string[] {
  const normalizedCurrent = currentRelativePath.replaceAll("\\", "/");
  const trimmed = specifier.trim();
  if (!trimmed) return [];
  const rawBases: string[] = [];

  if (tsPaths) {
    const basePrefix = [tsconfigDir, tsPaths.baseUrl].filter(Boolean).join("/");
    for (const [pattern, targets] of Object.entries(tsPaths.paths)) {
      const starIdx = pattern.indexOf("*");
      if (starIdx >= 0) {
        const prefix = pattern.slice(0, starIdx);
        const suffix = pattern.slice(starIdx + 1);
        if (trimmed.startsWith(prefix) && trimmed.endsWith(suffix)) {
          const captured = trimmed.slice(prefix.length, trimmed.length - suffix.length);
          for (const target of targets) {
            const mapped = target.replace("*", captured);
            rawBases.push(basePrefix ? `${basePrefix}/${mapped}` : mapped);
          }
        }
      } else if (pattern === trimmed) {
        for (const target of targets) {
          rawBases.push(basePrefix ? `${basePrefix}/${target}` : target);
        }
      }
    }
  }

  if (trimmed.startsWith("./") || trimmed.startsWith("../")) {
    const dir = dirnamePosix(normalizedCurrent);
    rawBases.push(dir ? `${dir}/${trimmed}` : trimmed);
  } else if (trimmed.startsWith("~/")) {
    const sub = trimmed.slice(2);
    const srcIdx = normalizedCurrent.indexOf("/src/");
    if (srcIdx !== -1) rawBases.push(`${normalizedCurrent.slice(0, srcIdx + 5)}${sub}`);
    rawBases.push(`src/${sub}`);
    rawBases.push(`apps/web/src/${sub}`);
  } else if (trimmed.startsWith("@/")) {
    const sub = trimmed.slice(2);
    rawBases.push(`src/${sub}`);
    rawBases.push(`apps/web/src/${sub}`);
  } else {
    rawBases.push(trimmed);
  }

  const out = new Set<string>();
  for (const base of rawBases) {
    for (const candidate of expandCandidateBases(base)) {
      out.add(candidate);
    }
  }
  return [...out];
}

function pickExportEntry(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of ["types", "import", "default", "require"]) {
    const picked = pickExportEntry(record[key]);
    if (picked) return picked;
  }
  return null;
}

export function splitPackageSpecifier(specifier: string): {
  readonly packageName: string;
  readonly subpath: string;
} | null {
  const trimmed = specifier.trim();
  if (
    !trimmed ||
    trimmed.startsWith(".") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("~/") ||
    trimmed.startsWith("@/")
  ) {
    return null;
  }
  const parts = trimmed.split("/");
  if (trimmed.startsWith("@")) {
    if (parts.length < 2) return null;
    return {
      packageName: `${parts[0]}/${parts[1]}`,
      subpath: parts.slice(2).join("/"),
    };
  }
  return {
    packageName: parts[0]!,
    subpath: parts.slice(1).join("/"),
  };
}

export function resolveNodeModuleEntryPaths(
  packageJsonText: string,
  packageDir: string,
  subpath = "",
): readonly string[] {
  const out = new Set<string>();
  try {
    const pkg = JSON.parse(packageJsonText) as Record<string, unknown>;
    const normalizedSub = subpath ? `./${subpath.replace(/^\.\//, "")}` : ".";
    if (pkg.exports && typeof pkg.exports === "object") {
      const exportsObj = pkg.exports as Record<string, unknown>;
      const direct = exportsObj[normalizedSub];
      const picked = pickExportEntry(direct);
      if (picked) {
        out.add(normalizePosixPath(`${packageDir}/${picked}`));
      }
      if (normalizedSub === "." && !picked) {
        const rootPicked = pickExportEntry(pkg.exports);
        if (rootPicked) out.add(normalizePosixPath(`${packageDir}/${rootPicked}`));
      }
    }
    if (!subpath) {
      for (const field of ["types", "typings", "module", "main"]) {
        const value = pkg[field];
        if (typeof value === "string" && value.trim()) {
          out.add(normalizePosixPath(`${packageDir}/${value}`));
        }
      }
    }
  } catch {
    // Ignore malformed package.json and fall back to index candidates.
  }

  const base = subpath ? `${packageDir}/${subpath}` : packageDir;
  for (const candidate of expandCandidateBases(base)) {
    out.add(candidate);
  }
  return [...out];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildDefinitionRegexes(symbol: string): {
  readonly exported: RegExp;
  readonly general: RegExp;
} {
  const s = escapeRegex(symbol);
  return {
    exported: new RegExp(
      `\\bexport\\s+(?:default\\s+)?(?:declare\\s+)?(?:abstract\\s+)?(?:async\\s+)?(?:function\\*?|class|const|let|var|interface|type|enum)\\s+${s}(?:\\s*<|\\b)|\\bexport\\s*\\{[^}]*\\b(?:as\\s+)?${s}\\b[^}]*\\}|\\bdeclare\\s+(?:function|const|let|var|class|interface|type|enum|namespace)\\s+${s}(?:\\s*<|\\b)|\\bpub\\s+(?:async\\s+)?(?:fn|struct|enum|trait|type|const)\\s+${s}\\b`,
    ),
    general: new RegExp(
      `(?:^|\\s)(?:async\\s+)?(?:function\\*?|class|interface|type|enum|def|fn|struct|trait|module|namespace)\\s+${s}(?:\\s*<|\\b)|\\b(?:const|let|var)\\s+${s}\\s*(?::[^=]+)?=|\\bfunc\\s+(?:\\([^)]*\\)\\s*)?${s}\\s*(?:\\[|\\()|^\\s*(?:export\\s+)?(?:static\\s+|private\\s+|public\\s+|protected\\s+|override\\s+|readonly\\s+|async\\s+|get\\s+|set\\s+)*${s}\\s*(?:<[^>]*>)?\\s*\\(|^\\s*(?:readonly\\s+)?${s}\\s*\\??\\s*[:=]\\s*(?:async\\s+)?(?:<[^>]*>)?\\s*(?:\\(|function\\b)|^\\s*(?:public|private|protected|static|virtual|override|inline|async)\\s+[A-Za-z0-9_<>,\\[\\]?\\s]+\\s+${s}\\s*\\(`,
    ),
  };
}

function isTestFile(path: string): boolean {
  return /\.(test|spec)\.[A-Za-z0-9]+$/.test(path) || path.includes("/__tests__/");
}

export function findLocalDefinitions(
  symbol: string,
  sourceText: string,
): readonly DefinitionMatchInput[] {
  const { exported, general } = buildDefinitionRegexes(symbol);
  const lines = sourceText.split(/\r?\n/);
  const matches: DefinitionMatchInput[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const lineContent = lines[i] ?? "";
    if (exported.test(lineContent) || general.test(lineContent)) {
      matches.push({ path: "", lineNumber: i + 1, lineContent });
    }
  }
  return matches;
}

export function findSymbolInText(symbol: string, sourceText: string): number | null {
  const matches = findLocalDefinitions(symbol, sourceText);
  if (matches.length > 0) return matches[0]!.lineNumber;
  const re = new RegExp(`\\b${escapeRegex(symbol)}\\b`);
  const lines = sourceText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (re.test(lines[i] ?? "")) return i + 1;
  }
  return null;
}

export function rankDefinitionCandidates(input: {
  readonly symbol: string;
  readonly currentPath: string;
  readonly currentLine: number;
  readonly currentText: string;
  readonly matches: readonly DefinitionMatchInput[];
  readonly importedSpecifier?: string | null | undefined;
}): readonly DefinitionCandidate[] {
  const { symbol, currentPath, currentLine, currentText } = input;
  const normalizedCurrent = currentPath.replaceAll("\\", "/");
  const currentDir = dirnamePosix(normalizedCurrent);
  const currentExt = extnamePosix(normalizedCurrent);
  const originIsTest = isTestFile(normalizedCurrent);
  const importSet = input.importedSpecifier
    ? new Set(resolveImportCandidates(normalizedCurrent, input.importedSpecifier))
    : new Set<string>();
  const { exported, general } = buildDefinitionRegexes(symbol);

  const combined = new Map<string, DefinitionCandidate>();
  const consider = (path: string, lineNumber: number, rawLine: string) => {
    const normalizedPath = path.replaceAll("\\", "/");
    if (normalizedPath === normalizedCurrent && lineNumber === currentLine) return;
    const dedupeKey = `${normalizedPath}:${lineNumber}`;
    if (combined.has(dedupeKey)) return;

    const isExported = exported.test(rawLine);
    const isGeneral = general.test(rawLine);
    const isDef = isExported || isGeneral;

    let score = 0;
    if (importSet.has(normalizedPath)) score += 100;
    if (isExported) score += 65;
    else if (isGeneral) score += 45;
    if (normalizedPath === normalizedCurrent) score += 20;
    else if (dirnamePosix(normalizedPath) === currentDir) score += 10;
    if (currentExt && extnamePosix(normalizedPath) === currentExt) score += 8;
    if (!originIsTest && isTestFile(normalizedPath)) score -= 45;

    combined.set(dedupeKey, {
      path: normalizedPath,
      lineNumber,
      preview: rawLine.trim().slice(0, 140),
      score,
      isDefinition: isDef,
      isExternal: normalizedPath.includes("/node_modules/") || normalizedPath.startsWith("/"),
    });
  };

  for (const local of findLocalDefinitions(symbol, currentText)) {
    consider(normalizedCurrent, local.lineNumber, local.lineContent);
  }
  for (const match of input.matches) {
    consider(match.path, match.lineNumber, match.lineContent);
  }

  return [...combined.values()]
    .sort(
      (a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.lineNumber - b.lineNumber,
    )
    .slice(0, 12);
}

export function shouldAutoJump(candidates: readonly DefinitionCandidate[]): boolean {
  if (candidates.length === 1) return true;
  if (candidates.length < 2) return false;
  const first = candidates[0]!;
  const second = candidates[1]!;
  return first.isDefinition && first.score - second.score >= 25;
}

function isInsideGutter(node: Node): boolean {
  const el = node instanceof Element ? node : node.parentElement;
  return Boolean(el?.closest("[data-column-number]"));
}

function collectCodeTextNodes(lineEl: Element): Text[] {
  const doc = lineEl.ownerDocument;
  const walker = doc.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (!isInsideGutter(current)) nodes.push(current as Text);
  }
  return nodes;
}

function columnFromTextNodes(nodes: readonly Text[], clientX: number, clientY: number): number {
  if (nodes.length === 0) return 0;
  const doc = nodes[0]!.ownerDocument;
  let totalChars = 0;
  const segments: Array<{ node: Text; start: number; length: number }> = [];
  for (const node of nodes) {
    const length = node.nodeValue?.length ?? 0;
    if (length === 0) continue;
    segments.push({ node, start: totalChars, length });
    totalChars += length;
  }
  if (totalChars === 0) return 0;

  const locate = (offset: number) => {
    for (const seg of segments) {
      if (offset <= seg.start + seg.length) {
        return { node: seg.node, offset: Math.max(0, offset - seg.start) };
      }
    }
    const last = segments.at(-1)!;
    return { node: last.node, offset: last.length };
  };

  const range = doc.createRange();
  let low = -1;
  let high = totalChars - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    const startPt = locate(mid);
    const endPt = locate(mid + 1);
    try {
      range.setStart(startPt.node, startPt.offset);
      range.setEnd(endPt.node, endPt.offset);
      const box = [...range.getClientRects()].at(-1);
      const isBefore =
        !box ||
        box.bottom <= clientY ||
        (box.top <= clientY && (box.left + box.right) / 2 <= clientX);
      if (isBefore) low = mid;
      else high = mid - 1;
    } catch {
      break;
    }
  }
  return low + 1;
}

export function resolveCodePointInShadowRoot(
  shadowRoot: ShadowRoot,
  clientX: number,
  clientY: number,
  lines: readonly string[],
): { readonly lineNumber: number; readonly column: number } | null {
  let lineEl: Element | null = null;
  const elements = shadowRoot.elementsFromPoint?.(clientX, clientY) ?? [];
  for (const el of elements) {
    const candidate = el.closest("[data-line]");
    if (candidate) {
      lineEl = candidate;
      break;
    }
  }

  if (!lineEl) {
    const rows = shadowRoot.querySelectorAll("[data-line]");
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        lineEl = row;
        break;
      }
    }
  }

  if (!lineEl) return null;
  const rawLine = lineEl.getAttribute("data-line");
  const lineNumber = rawLine ? Number.parseInt(rawLine, 10) : Number.NaN;
  if (!Number.isFinite(lineNumber) || lineNumber < 1 || lineNumber > lines.length) return null;

  const codeNodes = collectCodeTextNodes(lineEl);
  if (codeNodes.length > 0) {
    const column = columnFromTextNodes(codeNodes, clientX, clientY);
    return { lineNumber, column };
  }

  const doc = shadowRoot.ownerDocument;
  const caretPos = (
    doc as Document & {
      caretPositionFromPoint?: (
        x: number,
        y: number,
        options?: { shadowRoots?: ShadowRoot[] },
      ) => { offsetNode: Node; offset: number } | null;
    }
  ).caretPositionFromPoint?.(clientX, clientY, { shadowRoots: [shadowRoot] });
  if (
    caretPos?.offsetNode &&
    !isInsideGutter(caretPos.offsetNode) &&
    lineEl.contains(caretPos.offsetNode)
  ) {
    const range = doc.createRange();
    try {
      range.setStart(lineEl, 0);
      range.setEnd(caretPos.offsetNode, caretPos.offset);
      return { lineNumber, column: range.toString().length };
    } catch {
      return { lineNumber, column: 0 };
    }
  }
  return { lineNumber, column: 0 };
}

function buildTextSegments(nodes: readonly Text[]): {
  readonly segments: ReadonlyArray<{
    readonly node: Text;
    readonly start: number;
    readonly length: number;
  }>;
  readonly text: string;
} {
  const segments: Array<{ node: Text; start: number; length: number }> = [];
  let total = 0;
  let text = "";
  for (const node of nodes) {
    const value = node.nodeValue ?? "";
    if (value.length === 0) continue;
    segments.push({ node, start: total, length: value.length });
    total += value.length;
    text += value;
  }
  return { segments, text };
}

function locateSegmentPoint(
  segments: ReadonlyArray<{ readonly node: Text; readonly start: number; readonly length: number }>,
  offset: number,
  preferEnd = false,
): { readonly node: Text; readonly offset: number } {
  for (const seg of segments) {
    const segEnd = seg.start + seg.length;
    if (preferEnd ? offset <= segEnd : offset < segEnd) {
      return { node: seg.node, offset: Math.max(0, Math.min(seg.length, offset - seg.start)) };
    }
  }
  const last = segments.at(-1)!;
  return { node: last.node, offset: last.length };
}

function intersectRect(rect: DOMRect, clipRect?: DOMRect): CodeTokenRect | null {
  if (!clipRect) {
    return rect.width > 0 && rect.height > 0
      ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      : null;
  }
  const left = Math.max(rect.left, clipRect.left);
  const top = Math.max(rect.top, clipRect.top);
  const right = Math.min(rect.right, clipRect.right);
  const bottom = Math.min(rect.bottom, clipRect.bottom);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;
  return { left, top, width, height };
}

export function resolveCodeTokenInShadowRoot(
  shadowRoot: ShadowRoot,
  clientX: number,
  clientY: number,
  clipRect?: DOMRect,
): ResolvedCodeToken | null {
  let lineEl: Element | null = null;
  const elements = shadowRoot.elementsFromPoint?.(clientX, clientY) ?? [];
  for (const el of elements) {
    if (el.closest("[data-column-number]")) return null;
    const candidate = el.closest("[data-line]");
    if (candidate) {
      lineEl = candidate;
      break;
    }
  }

  if (!lineEl) {
    const rows = shadowRoot.querySelectorAll("[data-line]");
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        lineEl = row;
        break;
      }
    }
  }

  if (!lineEl) return null;
  const rawLine = lineEl.getAttribute("data-line");
  const lineNumber = rawLine ? Number.parseInt(rawLine, 10) : Number.NaN;
  if (!Number.isFinite(lineNumber) || lineNumber < 1) return null;

  const codeNodes = collectCodeTextNodes(lineEl);
  if (codeNodes.length === 0) return null;

  const { segments, text } = buildTextSegments(codeNodes);
  if (segments.length === 0 || text.length === 0) return null;

  const column = columnFromTextNodes(codeNodes, clientX, clientY);
  const span = extractGoToTargetSpan(text, column);
  if (!span || span.endColumn <= span.startColumn) return null;

  const startPt = locateSegmentPoint(segments, span.startColumn, false);
  const endPt = locateSegmentPoint(segments, span.endColumn, true);
  const range = shadowRoot.ownerDocument.createRange();
  try {
    range.setStart(startPt.node, startPt.offset);
    range.setEnd(endPt.node, endPt.offset);
  } catch {
    return null;
  }

  const rawRects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 && rect.height > 0,
  );
  if (rawRects.length === 0) return null;

  const hit = rawRects.some(
    (rect) =>
      clientX >= rect.left - 2 &&
      clientX <= rect.right + 2 &&
      clientY >= rect.top - 2 &&
      clientY <= rect.bottom + 2,
  );
  if (!hit) return null;

  const rects: CodeTokenRect[] = [];
  for (const rect of rawRects) {
    const clipped = intersectRect(rect, clipRect);
    if (clipped) rects.push(clipped);
  }
  if (rects.length === 0) return null;

  const clampedColumn = Math.max(
    span.startColumn,
    Math.min(column, Math.max(span.startColumn, span.endColumn - 1)),
  );
  return {
    lineNumber,
    column: clampedColumn,
    target: span.target,
    rects,
    range,
  };
}
