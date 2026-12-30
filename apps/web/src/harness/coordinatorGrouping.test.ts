import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import { extractReferencedThreadIds, resolveCoordinatorChildKeys } from "./coordinatorGrouping";

const envId = EnvironmentId.make("local");
const projId = ProjectId.make("proj");
const coordId = ThreadId.make("coord-thread-1");
const coordRef = scopeThreadRef(envId, coordId);
const coordinator = {
  ...coordRef,
  threadKey: scopedThreadKey(coordRef),
  alias: "Karina",
};

describe("coordinatorGrouping", () => {
  it("groups delegated, lineage, fork, and synced threads under the coordinator while respecting overrides", () => {
    const delegated = makeThreadFixture({
      environmentId: envId,
      projectId: projId,
      id: ThreadId.make("worker-delegated"),
      title: "Delegated worker",
      delegatedFrom: { environmentId: envId, threadId: coordId, title: "Karina" },
    });
    const forked = makeThreadFixture({
      environmentId: envId,
      projectId: projId,
      id: ThreadId.make("worker-forked"),
      title: "Forked worker",
      forkedFrom: { type: "run", threadId: coordId, runId: "run-1" as never },
    });
    const synced = makeThreadFixture({
      environmentId: envId,
      projectId: projId,
      id: ThreadId.make("worker-synced"),
      title: "Synced worker",
    });
    const manual = makeThreadFixture({
      environmentId: envId,
      projectId: projId,
      id: ThreadId.make("worker-manual"),
      title: "Manual worker",
    });
    const ungrouped = makeThreadFixture({
      environmentId: envId,
      projectId: projId,
      id: ThreadId.make("worker-ungrouped"),
      title: "Ungrouped worker",
      delegatedFrom: { environmentId: envId, threadId: coordId, title: "Karina" },
    });
    const unrelated = makeThreadFixture({
      environmentId: envId,
      projectId: projId,
      id: ThreadId.make("unrelated"),
      title: "Unrelated thread",
    });

    const syncedKey = scopedThreadKey(scopeThreadRef(envId, synced.id));
    const manualKey = scopedThreadKey(scopeThreadRef(envId, manual.id));
    const ungroupedKey = scopedThreadKey(scopeThreadRef(envId, ungrouped.id));

    const keys = resolveCoordinatorChildKeys({
      coordinator,
      threads: [delegated, forked, synced, manual, ungrouped, unrelated],
      syncedChildKeys: { [syncedKey]: true },
      overrides: { [manualKey]: "grouped", [ungroupedKey]: "ungrouped" },
    });

    expect(keys.has(scopedThreadKey(scopeThreadRef(envId, delegated.id)))).toBe(true);
    expect(keys.has(scopedThreadKey(scopeThreadRef(envId, forked.id)))).toBe(true);
    expect(keys.has(syncedKey)).toBe(true);
    expect(keys.has(manualKey)).toBe(true);
    expect(keys.has(ungroupedKey)).toBe(false);
    expect(keys.has(scopedThreadKey(scopeThreadRef(envId, unrelated.id)))).toBe(false);
  });

  it("extracts thread IDs from t3-thread URIs and JSON tool outputs", () => {
    const ids = extractReferencedThreadIds(`
      Launched worker [UI refactor](t3-thread://v2/env-1/abc12345-def0-4111-9222-333344445555).
      {"threadId":"worker-xyz-999"}
    `);
    expect(ids).toContain("abc12345-def0-4111-9222-333344445555");
    expect(ids).toContain("worker-xyz-999");
  });

  it("skips automatic grouping when autoGroup is false while preserving explicit overrides", () => {
    const delegated = makeThreadFixture({
      environmentId: envId,
      projectId: projId,
      id: ThreadId.make("worker-delegated"),
      title: "Delegated worker",
      delegatedFrom: { environmentId: envId, threadId: coordId, title: "Karina" },
    });
    const manual = makeThreadFixture({
      environmentId: envId,
      projectId: projId,
      id: ThreadId.make("worker-manual"),
      title: "Manual worker",
    });
    const delegatedKey = scopedThreadKey(scopeThreadRef(envId, delegated.id));
    const manualKey = scopedThreadKey(scopeThreadRef(envId, manual.id));

    const keys = resolveCoordinatorChildKeys({
      coordinator,
      threads: [delegated, manual],
      syncedChildKeys: {},
      overrides: { [manualKey]: "grouped" },
      autoGroup: false,
    });

    expect(keys.has(delegatedKey)).toBe(false);
    expect(keys.has(manualKey)).toBe(true);
  });
});
