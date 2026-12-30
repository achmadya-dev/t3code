/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  PullRequestInvolvement,
  PullRequestListInput,
  PullRequestListState,
} from "@t3tools/contracts/pullRequest";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLinkIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { PullRequestGlyph } from "../../components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../../components/pullRequest/pullRequestListPreferences";
import { resolvePullRequestState } from "../../components/pullRequest/pullRequestPresentation";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  useProjects,
  useQuietThreadShell,
  useServerConfigs,
  useThreadWorkspace,
} from "../../state/entities";
import { type EnvironmentQueryTarget, usePullRequestList } from "../../state/pullRequests";
import { formatRelativeTime } from "../harnessData";

export interface HarnessPullRequestsPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
}

const PullRequestIcon = PullRequestGlyph.pullRequest;

export function HarnessPullRequestsPanel({ threadRef, visible }: HarnessPullRequestsPanelProps) {
  const navigate = useNavigate();
  const nowIso = useNowMinute();
  const nowMs = Date.parse(nowIso);
  const workspace = useThreadWorkspace(threadRef);
  const shell = useQuietThreadShell(threadRef);
  const projects = useProjects();
  const serverConfigs = useServerConfigs();

  const activeProjectId = workspace?.projectId ?? shell?.projectId ?? null;
  const activeProject = activeProjectId
    ? (projects.find(
        (p) => p.environmentId === threadRef.environmentId && p.id === activeProjectId,
      ) ?? null)
    : null;
  const scopedProject = activeProject && !activeProject.isScratch ? activeProject : null;

  const [scope, setScope] = useState<"project" | "all">(scopedProject ? "project" : "all");
  const [stateFilter, setStateFilter] = useState<PullRequestListState>("open");
  const [involvement, setInvolvement] = useState<PullRequestInvolvement>("all");
  const [query, setQuery] = useState("");

  const capableEnvIds: EnvironmentId[] = [];
  for (const [envId, cfg] of serverConfigs) {
    if (cfg.environment.capabilities.pullRequests === true) {
      capableEnvIds.push(envId);
    }
  }
  const pullRequestsSupported = capableEnvIds.length > 0;
  const effectiveScope = scope === "project" && scopedProject ? "project" : "all";

  const targets: EnvironmentQueryTarget<PullRequestListInput>[] = [];
  if (visible && pullRequestsSupported) {
    if (effectiveScope === "project" && scopedProject) {
      if (capableEnvIds.includes(scopedProject.environmentId)) {
        targets.push({
          environmentId: scopedProject.environmentId,
          input: {
            state: stateFilter,
            involvement,
            projectId: scopedProject.id,
            limit: 50,
          },
        });
      }
    } else {
      for (const environmentId of capableEnvIds) {
        targets.push({
          environmentId,
          input: {
            state: stateFilter,
            involvement,
            limit: 50,
          },
        });
      }
    }
  }

  const list = usePullRequestList(targets);
  const entries = list.data?.entries ?? [];
  const normalizedQuery = query.trim().toLowerCase();
  const rows = normalizedQuery
    ? entries.filter((entry) =>
        [
          entry.title,
          `#${entry.number}`,
          entry.repository,
          entry.headBranch,
          entry.baseBranch,
          entry.author?.login,
          entry.author?.name,
        ].some((value) => value?.toLowerCase().includes(normalizedQuery)),
      )
    : entries;

  const openFullModal = () => {
    const base = readPullRequestListPreferences();
    void navigate({
      to: "/pull-requests",
      search:
        effectiveScope === "project" && scopedProject
          ? {
              ...base,
              environmentId: scopedProject.environmentId,
              projectId: scopedProject.id,
            }
          : {
              ...base,
              environmentId: undefined,
              projectId: undefined,
            },
    });
  };

  if (!pullRequestsSupported) {
    return (
      <div className="harness-ui harness-empty" lang="en">
        <PullRequestIcon className="size-6" />
        <p>Pull requests are unavailable on this server version.</p>
      </div>
    );
  }

  return (
    <div className="harness-ui harness-panel flex min-h-0 flex-1 flex-col" lang="en">
      <div className="harness-panel-header" data-stack="true">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <PullRequestIcon className="harness-ink size-4 shrink-0" />
            <h2 className="truncate text-sm font-semibold">
              {effectiveScope === "project" && scopedProject
                ? `PRs · ${scopedProject.title}`
                : "PRs"}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Refresh pull requests"
              disabled={list.isPending}
              onClick={() => list.refresh()}
            >
              <RefreshCwIcon className={list.isPending ? "animate-spin" : undefined} />
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={openFullModal}
              aria-label="Open full Pull requests modal"
            >
              <ExternalLinkIcon />
              Full view
            </Button>
          </div>
        </div>
        <div className="harness-list-controls">
          <div className="flex flex-wrap items-center gap-1.5">
            {scopedProject ? (
              <>
                <Button
                  variant={effectiveScope === "project" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setScope("project")}
                >
                  This project
                </Button>
                <Button
                  variant={effectiveScope === "all" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setScope("all")}
                >
                  All projects
                </Button>
              </>
            ) : null}
            <Button
              variant={stateFilter === "open" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setStateFilter("open")}
            >
              Open
            </Button>
            <Button
              variant={stateFilter === "merged" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setStateFilter("merged")}
            >
              Merged
            </Button>
            <Button
              variant={stateFilter === "closed" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setStateFilter("closed")}
            >
              Closed
            </Button>
            <Button
              variant={involvement === "all" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setInvolvement("all")}
            >
              All
            </Button>
            <Button
              variant={involvement === "reviewing" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setInvolvement("reviewing")}
            >
              Reviewing
            </Button>
            <Button
              variant={involvement === "authored" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setInvolvement("authored")}
            >
              Authored
            </Button>
          </div>
          <div className="harness-search">
            <SearchIcon />
            <Input
              size="compact"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter pull requests…"
              aria-label="Filter pull requests"
            />
          </div>
        </div>
      </div>

      <div className="harness-scroll min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {list.error && rows.length === 0 ? (
          <div className="harness-empty">
            <p>{list.error.message}</p>
            <Button variant="outline" size="xs" onClick={list.retry}>
              Retry
            </Button>
          </div>
        ) : list.awaitingFirstAnswer && rows.length === 0 ? (
          <p className="p-3 text-center text-xs text-muted-foreground">Loading pull requests…</p>
        ) : rows.length === 0 ? (
          <div className="harness-empty">
            <PullRequestIcon className="size-5" />
            <p>No {stateFilter} pull requests found.</p>
          </div>
        ) : (
          rows.map((entry) => {
            const presentation = resolvePullRequestState({
              state: entry.state,
              isDraft: entry.isDraft,
            });
            const StatusIcon = presentation.Icon;
            return (
              <button
                key={`${entry.environmentId}:${entry.projectId}:${entry.host}:${entry.repository}#${entry.number}`}
                type="button"
                className="harness-choice"
                onClick={() =>
                  useRightPanelStore.getState().openPullRequest(threadRef, {
                    environmentId: entry.environmentId,
                    projectId: entry.projectId,
                    host: entry.host,
                    repository: entry.repository,
                    number: entry.number,
                    url: entry.url,
                  })
                }
              >
                <StatusIcon className={`size-4 shrink-0 ${presentation.toneClassName}`} />
                <span className="harness-list-row-body">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{entry.title}</span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      #{entry.number} · {entry.repository}
                    </span>
                  </span>
                  <span className="harness-list-row-meta shrink-0 text-xs text-muted-foreground">
                    <span className="max-w-44 truncate font-mono">
                      {entry.headBranch} → {entry.baseBranch}
                    </span>
                    {entry.author?.login ? <span>@{entry.author.login}</span> : null}
                    <span className="shrink-0">{formatRelativeTime(entry.updatedAt, nowMs)}</span>
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export default HarnessPullRequestsPanel;
