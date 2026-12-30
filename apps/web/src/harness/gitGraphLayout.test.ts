import { describe, expect, it } from "vite-plus/test";

import { computeGitGraphLayout } from "./gitGraphLayout";

describe("gitGraphLayout", () => {
  it("keeps linear history in a single lane", () => {
    const layout = computeGitGraphLayout([
      { sha: "c3", parents: ["c2"] },
      { sha: "c2", parents: ["c1"] },
      { sha: "c1", parents: [] },
    ]);
    expect(layout.maxLanes).toBe(1);
    expect(layout.rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(layout.rows[2]?.isRoot).toBe(true);
  });

  it("assigns a second lane for branched merge history and rejoins at the common ancestor", () => {
    const layout = computeGitGraphLayout([
      { sha: "merge", parents: ["main2", "feat1"] },
      { sha: "feat1", parents: ["base"] },
      { sha: "main2", parents: ["base"] },
      { sha: "base", parents: [] },
    ]);
    expect(layout.maxLanes).toBe(2);
    expect(layout.rows[0]?.isMerge).toBe(true);
    expect(layout.rows[0]?.lane).toBe(0);
    expect(layout.rows[1]?.lane).toBe(1);
    expect(layout.rows[2]?.lane).toBe(0);
    expect(layout.rows[3]?.lane).toBe(0);
    expect(layout.rows[3]?.isRoot).toBe(true);
  });

  it("handles multiple active branch heads cleanly", () => {
    const layout = computeGitGraphLayout([
      { sha: "tip-a", parents: ["root"] },
      { sha: "tip-b", parents: ["root"] },
      { sha: "root", parents: [] },
    ]);
    expect(layout.maxLanes).toBe(2);
    expect(layout.rows[0]?.lane).toBe(0);
    expect(layout.rows[1]?.lane).toBe(1);
    expect(layout.rows[2]?.lane).toBe(0);
  });

  it("converges duplicate rightward first-parent lanes immediately", () => {
    const layout = computeGitGraphLayout([
      { sha: "merge", parents: ["a", "b"] },
      { sha: "a", parents: ["base"] },
      { sha: "b", parents: ["c"] },
      { sha: "c", parents: ["base"] },
      { sha: "d", parents: ["base"] },
      { sha: "base", parents: [] },
    ]);
    const baseRow = layout.rows.find((row) => row.sha === "base")!;
    expect(baseRow.lane).toBe(0);
    const rowC = layout.rows.find((row) => row.sha === "c")!;
    expect(rowC.edges.some((e) => e.kind === "bottom" && e.toLane === 0)).toBe(true);
    expect(layout.rows.at(-1)?.isRoot).toBe(true);
  });
});
