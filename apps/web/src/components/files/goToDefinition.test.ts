import { describe, expect, it } from "vite-plus/test";

import {
  extractGoToTarget,
  extractGoToTargetSpan,
  findSymbolInText,
  parseFileImports,
  parseTsConfigPaths,
  rankDefinitionCandidates,
  resolveImportCandidates,
  resolveNodeModuleEntryPaths,
  shouldAutoJump,
  splitPackageSpecifier,
} from "./goToDefinition";

describe("goToDefinition", () => {
  it("extracts import paths and symbol identifiers while ignoring keywords", () => {
    expect(extractGoToTarget(`import { foo } from "./utils/helper";`, 25)).toEqual({
      kind: "import-path",
      specifier: "./utils/helper",
    });
    expect(extractGoToTarget(`const result = computeTotal(items);`, 18)).toEqual({
      kind: "symbol",
      name: "computeTotal",
    });
    expect(extractGoToTarget(`return computeTotal(items);`, 2)).toBeNull();
  });

  it("parses ES and Python imports", () => {
    const imports = parseFileImports(`
      import DefaultWidget, { alpha, beta as localBeta } from "./widgets";
      import * as helpers from "~/lib/helpers";
      from app.services import fetch_user as load_user
    `);
    expect(imports.get("DefaultWidget")).toBe("./widgets");
    expect(imports.get("alpha")).toBe("./widgets");
    expect(imports.get("localBeta")).toBe("./widgets");
    expect(imports.get("helpers")).toBe("~/lib/helpers");
    expect(imports.get("load_user")).toBe("app/services");
  });

  it("expands relative and alias import candidates", () => {
    const candidates = resolveImportCandidates("apps/web/src/harness/panel.ts", "./utils");
    expect(candidates).toContain("apps/web/src/harness/utils.ts");
    expect(candidates).toContain("apps/web/src/harness/utils.tsx");
    expect(candidates).toContain("apps/web/src/harness/utils/index.ts");
  });

  it("prioritizes imported exported definitions over references and test files", () => {
    const ranked = rankDefinitionCandidates({
      symbol: "formatRelativeTime",
      currentPath: "apps/web/src/harness/components/Board.tsx",
      currentLine: 20,
      currentText: `import { formatRelativeTime } from "../harnessData";`,
      importedSpecifier: "../harnessData",
      matches: [
        {
          path: "apps/web/src/harness/harnessData.test.ts",
          lineNumber: 12,
          lineContent: "expect(formatRelativeTime(x, y)).toBe('now');",
        },
        {
          path: "apps/web/src/harness/harnessData.ts",
          lineNumber: 80,
          lineContent: "export function formatRelativeTime(iso: string, nowMs: number): string {",
        },
        {
          path: "apps/web/src/harness/other.ts",
          lineNumber: 5,
          lineContent: "return formatRelativeTime(a, b);",
        },
      ],
    });
    expect(ranked[0]?.path).toBe("apps/web/src/harness/harnessData.ts");
    expect(ranked[0]?.lineNumber).toBe(80);
    expect(shouldAutoJump(ranked)).toBe(true);
  });

  it("parses tsconfig paths and resolves package exports for node_modules fallback", () => {
    const tsPaths = parseTsConfigPaths(`{
      // comment
      "compilerOptions": {
        "baseUrl": ".",
        "paths": { "@app/*": ["src/*"], },
      }
    }`);
    expect(tsPaths?.paths["@app/*"]).toEqual(["src/*"]);
    expect(resolveImportCandidates("src/main.ts", "@app/util", tsPaths)).toContain("src/util.ts");
    expect(splitPackageSpecifier("@types/react/index")).toEqual({
      packageName: "@types/react",
      subpath: "index",
    });
    expect(splitPackageSpecifier("./local")).toBeNull();
    const entries = resolveNodeModuleEntryPaths(
      JSON.stringify({
        exports: { ".": { types: "./index.d.ts", import: "./index.js" } },
      }),
      "node_modules/demo",
    );
    expect(entries[0]).toBe("node_modules/demo/index.d.ts");
  });

  it("matches generic, declare, arrow property, and multi-language definitions", () => {
    const dts = [
      "export interface Box<T> {",
      "  value: T;",
      "}",
      "export declare function useState<S>(initial: S): [S, (v: S) => void];",
      "export const handler = async (x: number) => x;",
      "def load_items():",
      "func (s *Server) Start() error {",
    ].join("\n");
    expect(findSymbolInText("Box", dts)).toBe(1);
    expect(findSymbolInText("useState", dts)).toBe(4);
    expect(findSymbolInText("handler", dts)).toBe(5);
    expect(findSymbolInText("load_items", dts)).toBe(6);
    expect(findSymbolInText("Start", dts)).toBe(7);
  });

  it("extracts exact target spans for import paths, symbols, and single-letter generics", () => {
    const importLine = `import { foo } from "./utils/helper";`;
    expect(extractGoToTargetSpan(importLine, 25)).toEqual({
      target: { kind: "import-path", specifier: "./utils/helper" },
      startColumn: 21,
      endColumn: 35,
    });

    const callLine = `const result = computeTotal(items);`;
    expect(extractGoToTargetSpan(callLine, 18)).toEqual({
      target: { kind: "symbol", name: "computeTotal" },
      startColumn: 15,
      endColumn: 27,
    });

    expect(extractGoToTargetSpan(`function Box<T>(value: T) {}`, 13)).toEqual({
      target: { kind: "symbol", name: "T" },
      startColumn: 13,
      endColumn: 14,
    });
    expect(extractGoToTargetSpan(`const x = null;`, 11)).toBeNull();
    expect(extractGoToTargetSpan(`const n = 12345;`, 11)).toBeNull();
  });
});
