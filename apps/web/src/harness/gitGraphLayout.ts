export interface GraphCommitInput {
  readonly sha: string;
  readonly parents: readonly string[];
}

export interface GraphEdge {
  readonly fromLane: number;
  readonly toLane: number;
  readonly colorIndex: number;
  readonly kind: "top" | "bottom";
}

export interface GraphNodeLayout {
  readonly sha: string;
  readonly lane: number;
  readonly colorIndex: number;
  readonly isMerge: boolean;
  readonly isRoot: boolean;
  readonly edges: readonly GraphEdge[];
  readonly rowMaxLanes: number;
}

export interface GraphLayoutResult {
  readonly rows: readonly GraphNodeLayout[];
  readonly maxLanes: number;
}

export const GRAPH_LANE_COLORS = [
  "#34d399",
  "#a78bfa",
  "#38bdf8",
  "#fbbf24",
  "#fb7185",
  "#a3e635",
  "#2dd4bf",
  "#f472b6",
] as const;

export function laneColor(colorIndex: number): string {
  return GRAPH_LANE_COLORS[Math.abs(colorIndex) % GRAPH_LANE_COLORS.length]!;
}

/**
 * Computes a deterministic multi-lane DAG layout matching SourceTree / VS Code Git Graph.
 * Each row carries incoming (`top`: row top -> center) and outgoing (`bottom`: center -> row bottom)
 * edges so each table row can render its own crisp aligned SVG cell.
 */
export function computeGitGraphLayout(commits: readonly GraphCommitInput[]): GraphLayoutResult {
  const lanes: Array<string | null> = [];
  const laneColors: number[] = [];
  let nextColor = 0;
  let globalMaxLanes = 1;
  const rows: GraphNodeLayout[] = [];

  const allocateColor = () => {
    const color = nextColor % GRAPH_LANE_COLORS.length;
    nextColor += 1;
    return color;
  };

  const compactTrailingNulls = () => {
    while (lanes.length > 0 && lanes.at(-1) === null) {
      lanes.pop();
      laneColors.pop();
    }
  };

  const findEmptySlot = (preferredStart = 0, isBlocked?: (idx: number) => boolean) => {
    const isFree = (idx: number) => lanes[idx] === null && !(isBlocked?.(idx) ?? false);
    for (let i = preferredStart; i < lanes.length; i += 1) {
      if (isFree(i)) return i;
    }
    if (preferredStart > 0) {
      for (let i = 0; i < Math.min(preferredStart, lanes.length); i += 1) {
        if (isFree(i)) return i;
      }
    }
    lanes.push(null);
    laneColors.push(allocateColor());
    return lanes.length - 1;
  };

  for (const commit of commits) {
    const edges: GraphEdge[] = [];
    const matchingLanes: number[] = [];
    for (let i = 0; i < lanes.length; i += 1) {
      if (lanes[i] === commit.sha) matchingLanes.push(i);
    }

    let lane: number;
    let colorIndex: number;

    if (matchingLanes.length > 0) {
      lane = matchingLanes[0]!;
      colorIndex = laneColors[lane] ?? allocateColor();
      // Pass-through top edges for active lanes + converge duplicate lanes into `lane`.
      for (let i = 0; i < lanes.length; i += 1) {
        const expected = lanes[i];
        if (expected === null || expected === undefined) continue;
        if (expected === commit.sha) {
          edges.push({
            fromLane: i,
            toLane: lane,
            colorIndex: laneColors[i] ?? colorIndex,
            kind: "top",
          });
          if (i !== lane) {
            lanes[i] = null;
          }
        } else {
          edges.push({ fromLane: i, toLane: i, colorIndex: laneColors[i] ?? 0, kind: "top" });
        }
      }
    } else {
      lane = findEmptySlot(0);
      colorIndex = allocateColor();
      laneColors[lane] = colorIndex;
      for (let i = 0; i < lanes.length; i += 1) {
        if (i !== lane && lanes[i] !== null) {
          edges.push({ fromLane: i, toLane: i, colorIndex: laneColors[i] ?? 0, kind: "top" });
        }
      }
    }

    const rowWidthBefore = Math.max(lanes.length, lane + 1);
    const lanesBeforeBottom = [...lanes];
    const parents = commit.parents;
    const isMerge = parents.length > 1;
    const isRoot = parents.length === 0;

    if (isRoot) {
      lanes[lane] = null;
    } else {
      const firstParent = parents[0]!;
      const existingFirstParentLane = lanes.findIndex(
        (sha, idx) => idx !== lane && sha === firstParent,
      );
      if (existingFirstParentLane >= 0 && existingFirstParentLane < lane) {
        // Current branch merges cleanly leftward into an existing lane carrying firstParent.
        lanes[lane] = null;
        edges.push({
          fromLane: lane,
          toLane: existingFirstParentLane,
          colorIndex,
          kind: "bottom",
        });
      } else {
        lanes[lane] = firstParent;
        edges.push({
          fromLane: lane,
          toLane: lane,
          colorIndex,
          kind: "bottom",
        });
        // Converge any rightward duplicate lane carrying firstParent into `lane` immediately.
        if (existingFirstParentLane > lane) {
          const dupColor = laneColors[existingFirstParentLane] ?? colorIndex;
          lanes[existingFirstParentLane] = null;
          edges.push({
            fromLane: existingFirstParentLane,
            toLane: lane,
            colorIndex: dupColor,
            kind: "bottom",
          });
        }
      }

      for (let p = 1; p < parents.length; p += 1) {
        const parentSha = parents[p]!;
        const existingLane = lanes.findIndex((sha) => sha === parentSha);
        if (existingLane >= 0) {
          if (
            !edges.some(
              (edge) =>
                edge.kind === "bottom" && edge.fromLane === lane && edge.toLane === existingLane,
            )
          ) {
            edges.push({
              fromLane: lane,
              toLane: existingLane,
              colorIndex: laneColors[existingLane] ?? colorIndex,
              kind: "bottom",
            });
          }
        } else {
          const branchSlot = findEmptySlot(
            lane + 1,
            (idx) => lanesBeforeBottom[idx] !== null && lanesBeforeBottom[idx] !== undefined,
          );
          const branchColor = allocateColor();
          lanes[branchSlot] = parentSha;
          laneColors[branchSlot] = branchColor;
          edges.push({
            fromLane: lane,
            toLane: branchSlot,
            colorIndex: branchColor,
            kind: "bottom",
          });
        }
      }
    }

    // Bottom pass-through edges for every other lane that carried a line from above.
    for (let i = 0; i < lanes.length; i += 1) {
      const expected = lanes[i];
      if (expected === null || expected === undefined) continue;
      if (i === lane || lanesBeforeBottom[i] !== expected) continue;
      if (
        !edges.some((edge) => edge.kind === "bottom" && edge.fromLane === i && edge.toLane === i)
      ) {
        edges.push({
          fromLane: i,
          toLane: i,
          colorIndex: laneColors[i] ?? 0,
          kind: "bottom",
        });
      }
    }

    const rowMaxLanes = Math.max(rowWidthBefore, lanes.length, lane + 1);
    globalMaxLanes = Math.max(globalMaxLanes, rowMaxLanes);

    rows.push({
      sha: commit.sha,
      lane,
      colorIndex,
      isMerge,
      isRoot,
      edges,
      rowMaxLanes,
    });

    compactTrailingNulls();
  }

  return { rows, maxLanes: globalMaxLanes };
}
