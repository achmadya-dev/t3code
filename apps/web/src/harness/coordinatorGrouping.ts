import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { HarnessCoordinatorConfig } from "./types";

export type CoordinatorGroupOverride = "grouped" | "ungrouped";

export type CoordinatorGroupableThread = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "archivedAt" | "deletedAt" | "lineage" | "forkedFrom" | "delegatedFrom"
>;

export function resolveCoordinatorChildKeys(input: {
  readonly coordinator: HarnessCoordinatorConfig | null;
  readonly threads: readonly CoordinatorGroupableThread[];
  readonly syncedChildKeys: Readonly<Record<string, true>>;
  readonly overrides: Readonly<Record<string, CoordinatorGroupOverride>>;
  readonly autoGroup?: boolean;
}): Set<string> {
  const result = new Set<string>();
  const coordinator = input.coordinator;
  if (!coordinator) return result;
  const autoGroup = input.autoGroup ?? true;

  for (const thread of input.threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (key === coordinator.threadKey) continue;

    const override = input.overrides[key];
    if (override === "ungrouped") continue;
    if (override === "grouped") {
      result.add(key);
      continue;
    }
    if (!autoGroup) continue;

    const matchesDelegated =
      thread.delegatedFrom != null &&
      thread.delegatedFrom.environmentId === coordinator.environmentId &&
      thread.delegatedFrom.threadId === coordinator.threadId;
    const matchesLineage =
      thread.environmentId === coordinator.environmentId &&
      thread.lineage.parentThreadId === coordinator.threadId;
    const matchesFork =
      thread.environmentId === coordinator.environmentId &&
      thread.forkedFrom?.type === "run" &&
      thread.forkedFrom.threadId === coordinator.threadId;
    const matchesSynced = input.syncedChildKeys[key] === true;

    if (matchesDelegated || matchesLineage || matchesFork || matchesSynced) {
      result.add(key);
    }
  }
  return result;
}

const THREAD_URI_PATTERN = /t3-thread:\/\/v2\/[^/\s)\]"']+\/([A-Za-z0-9:_-]{8,128})/g;
const THREAD_ID_JSON_PATTERN =
  /"(?:threadId|childThreadId|launchedThreadId|relatedThreadKey)"\s*:\s*"(?:[^":]+:)?([A-Za-z0-9_-]{8,128})"/g;

export function extractReferencedThreadIds(text: string): readonly string[] {
  const ids = new Set<string>();
  for (const pattern of [THREAD_URI_PATTERN, THREAD_ID_JSON_PATTERN]) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null = pattern.exec(text);
    while (match !== null) {
      const id = match[1]?.trim();
      if (id) ids.add(id);
      match = pattern.exec(text);
    }
  }
  return [...ids];
}
