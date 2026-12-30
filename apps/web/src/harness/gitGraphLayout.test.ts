import { describe, expect, it } from "vite-plus/test";

import { computeGitGraphLayout, type GraphLayoutResult } from "./gitGraphLayout";

function expectContinuousUniqueEdges(layout: GraphLayoutResult) {
  for (let i = 0; i < layout.rows.length; i += 1) {
    const row = layout.rows[i]!;
    const seen = new Set<string>();
    for (const edge of row.edges) {
      const key = `${edge.kind}:${edge.fromLane}:${edge.toLane}`;
      expect(seen.has(key), `duplicate edge ${key} on row ${row.sha}`).toBe(false);
      seen.add(key);
    }
    const nextRow = layout.rows[i + 1];
    if (!nextRow) continue;
    const bottomTargets = new Set(
      row.edges.filter((edge) => edge.kind === "bottom").map((edge) => edge.toLane),
    );
    const nextTopSources = new Set(
      nextRow.edges.filter((edge) => edge.kind === "top").map((edge) => edge.fromLane),
    );
    expect(nextTopSources, `continuity from ${row.sha} to ${nextRow.sha}`).toEqual(bottomTargets);
  }
}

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
    expectContinuousUniqueEdges(layout);
  });

  it("does not add a vertical bottom edge for a newly opened merge branch lane", () => {
    const layout = computeGitGraphLayout([
      { sha: "merge", parents: ["main2", "feat1"] },
      { sha: "feat1", parents: ["main2"] },
      { sha: "main2", parents: [] },
    ]);
    const mergeRow = layout.rows[0]!;
    const bottomEdges = mergeRow.edges.filter((edge) => edge.kind === "bottom");
    expect(bottomEdges.map((edge) => [edge.fromLane, edge.toLane])).toEqual([
      [0, 0],
      [0, 1],
    ]);
    expect(bottomEdges.some((edge) => edge.fromLane === 1 && edge.toLane === 1)).toBe(false);
    expectContinuousUniqueEdges(layout);
  });

  it("keeps pass-through vertical edges for already active lanes during a merge", () => {
    const layout = computeGitGraphLayout([
      { sha: "tip-main", parents: ["merge"] },
      { sha: "tip-side", parents: ["side1"] },
      { sha: "merge", parents: ["main2", "feat1"] },
      { sha: "feat1", parents: ["main2"] },
      { sha: "side1", parents: ["main2"] },
      { sha: "main2", parents: [] },
    ]);
    const mergeRow = layout.rows.find((row) => row.sha === "merge")!;
    const bottomEdges = mergeRow.edges.filter((edge) => edge.kind === "bottom");
    expect(bottomEdges.some((edge) => edge.fromLane === 0 && edge.toLane === 0)).toBe(true);
    expect(bottomEdges.some((edge) => edge.fromLane === 0 && edge.toLane === 2)).toBe(true);
    expect(bottomEdges.some((edge) => edge.fromLane === 1 && edge.toLane === 1)).toBe(true);
    expect(bottomEdges.some((edge) => edge.fromLane === 2 && edge.toLane === 2)).toBe(false);
    expectContinuousUniqueEdges(layout);
  });

  it("keeps an existing branch lane continuous when merged again", () => {
    const layout = computeGitGraphLayout([
      { sha: "m1", parents: ["m0", "b1"] },
      { sha: "b1", parents: ["shared"] },
      { sha: "m0", parents: ["base", "shared"] },
      { sha: "shared", parents: ["base"] },
      { sha: "base", parents: [] },
    ]);
    const m0Row = layout.rows.find((row) => row.sha === "m0")!;
    const bottomEdges = m0Row.edges.filter((edge) => edge.kind === "bottom");
    expect(bottomEdges.some((edge) => edge.fromLane === 0 && edge.toLane === 0)).toBe(true);
    expect(bottomEdges.some((edge) => edge.fromLane === 0 && edge.toLane === 1)).toBe(true);
    expect(bottomEdges.some((edge) => edge.fromLane === 1 && edge.toLane === 1)).toBe(true);
    expectContinuousUniqueEdges(layout);
  });

  it("handles multi-commit branches and consecutive merges without spikes or breaks", () => {
    const layout = computeGitGraphLayout([
      { sha: "m1", parents: ["m2", "g1"] },
      { sha: "g1", parents: ["m2"] },
      { sha: "m2", parents: ["m3", "p2"] },
      { sha: "p2", parents: ["p1"] },
      { sha: "p1", parents: ["m3"] },
      { sha: "m3", parents: ["m4", "v1"] },
      { sha: "v1", parents: ["m4"] },
      { sha: "m4", parents: ["base", "y1"] },
      { sha: "y1", parents: ["base"] },
      { sha: "base", parents: [] },
    ]);
    for (const sha of ["m1", "m2", "m3", "m4"]) {
      const row = layout.rows.find((r) => r.sha === sha)!;
      const bottomEdges = row.edges.filter((edge) => edge.kind === "bottom");
      expect(bottomEdges.map((edge) => [edge.fromLane, edge.toLane])).toEqual([
        [0, 0],
        [0, 1],
      ]);
    }
    expectContinuousUniqueEdges(layout);
  });

  it("handles rightward duplicate first-parent convergence on a merge without reusing cleared lane", () => {
    const layout = computeGitGraphLayout([
      { sha: "head", parents: ["m"] },
      { sha: "side", parents: ["p0"] },
      { sha: "m", parents: ["p0", "p1"] },
      { sha: "p1", parents: ["p0"] },
      { sha: "p0", parents: [] },
    ]);
    const mRow = layout.rows.find((row) => row.sha === "m")!;
    const bottomEdges = mRow.edges.filter((edge) => edge.kind === "bottom");
    expect(bottomEdges.some((edge) => edge.fromLane === 0 && edge.toLane === 0)).toBe(true);
    expect(bottomEdges.some((edge) => edge.fromLane === 1 && edge.toLane === 0)).toBe(true);
    expect(bottomEdges.some((edge) => edge.fromLane === 0 && edge.toLane === 2)).toBe(true);
    expect(bottomEdges.some((edge) => edge.fromLane === 1 && edge.toLane === 1)).toBe(false);
    expect(bottomEdges.some((edge) => edge.fromLane === 2 && edge.toLane === 2)).toBe(false);
    expectContinuousUniqueEdges(layout);
  });

  it("deduplicates repeated parent entries on a merge commit", () => {
    const layout = computeGitGraphLayout([
      { sha: "dup-first", parents: ["a", "a"] },
      { sha: "a", parents: ["b", "c", "c"] },
      { sha: "b", parents: ["root"] },
      { sha: "c", parents: ["root"] },
      { sha: "root", parents: [] },
    ]);
    const dupFirstRow = layout.rows[0]!;
    expect(dupFirstRow.edges.filter((edge) => edge.kind === "bottom")).toHaveLength(1);
    const aRow = layout.rows[1]!;
    const aBottoms = aRow.edges.filter((edge) => edge.kind === "bottom");
    expect(aBottoms.map((edge) => [edge.fromLane, edge.toLane])).toEqual([
      [0, 0],
      [0, 1],
    ]);
    expectContinuousUniqueEdges(layout);
  });
});
