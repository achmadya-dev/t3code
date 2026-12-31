/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ISSUE_LIST_MAX_EXCLUDED_PROJECTS, type IssueInvolvement } from "@t3tools/contracts/issue";
import { useNavigate } from "@tanstack/react-router";
import { CircleDotIcon, ExternalLinkIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { readIssueListPreferences } from "../../components/issue/issueListPreferences";
import { issueStatePresentation } from "../../components/issue/issuePresentation";
import { issueListTargets } from "../../components/issue/issuesSearch.logic";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useRightPanelStore } from "../../rightPanelStore";
import { useProjects, useQuietThreadShell, useThreadWorkspace } from "../../state/entities";
import { useEnvironments, useIssuesSupported } from "../../state/environments";
import { useIssueList } from "../../state/issues";

export interface HarnessIssuesPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
}

export default function HarnessIssuesPanel({ threadRef, visible }: HarnessIssuesPanelProps) {
  const navigate = useNavigate();
  const [scope, setScope] = useState<"project" | "all">("project");
  const [stateFilter, setStateFilter] = useState<"open" | "closed">("open");
  const [involvement, setInvolvement] = useState<IssueInvolvement>("assigned");
  const [query, setQuery] = useState("");
  const workspace = useThreadWorkspace(threadRef);
  const shell = useQuietThreadShell(threadRef);
  const projects = useProjects();
  const environmentsState = useEnvironments();
  const issuesSupported = useIssuesSupported();

  const activeProjectId = workspace?.projectId ?? shell?.projectId ?? null;
  const activeProject = activeProjectId
    ? (projects.find(
        (p) => p.environmentId === threadRef.environmentId && p.id === activeProjectId,
      ) ?? null)
    : null;

  const hiddenProjects: Array<readonly [EnvironmentId, ProjectId]> = [];
  if (scope === "project" && activeProject) {
    for (const p of projects) {
      if (p.archivedAt) continue;
      if (p.environmentId === activeProject.environmentId && p.id === activeProject.id) continue;
      hiddenProjects.push([p.environmentId, p.id]);
      if (hiddenProjects.length >= ISSUE_LIST_MAX_EXCLUDED_PROJECTS) break;
    }
  }

  const capableEnvIds = environmentsState.environments.map((env) => env.environmentId);
  const targets =
    visible && issuesSupported && capableEnvIds.length > 0
      ? issueListTargets(
          capableEnvIds,
          projects,
          hiddenProjects.length > 0 ? hiddenProjects : undefined,
          {
            state: stateFilter,
            involvement,
            ...(query.trim() ? { q: query.trim() } : {}),
            limit: 40,
          },
        )
      : [];
  const list = useIssueList(targets);
  const rows = list.answers.flatMap(([environmentId, answer]) =>
    answer.entries.map((issue) => ({ environmentId, issue })),
  );

  const openFullModal = () => {
    const base = readIssueListPreferences();
    void navigate({
      to: "/issues",
      search: {
        ...base,
        who: involvement,
        hideProjects: scope === "project" && hiddenProjects.length > 0 ? hiddenProjects : undefined,
      },
    });
  };

  if (!issuesSupported) {
    return (
      <div className="harness-ui harness-empty" lang="en">
        <CircleDotIcon className="size-6" />
        <p>Issues are unavailable on this server version.</p>
      </div>
    );
  }

  return (
    <div className="harness-ui harness-panel flex min-h-0 flex-1 flex-col" lang="en">
      <div className="harness-panel-header" data-stack="true">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <CircleDotIcon className="harness-ink size-4 shrink-0" />
            <h2 className="truncate text-sm font-semibold">
              {scope === "project" && activeProject ? `Issues · ${activeProject.title}` : "Issues"}
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label="Refresh issues"
              disabled={list.isPending}
              onClick={() => list.refresh()}
            >
              <RefreshCwIcon className={list.isPending ? "animate-spin" : undefined} />
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={openFullModal}
              aria-label="Open full Issues modal"
            >
              <ExternalLinkIcon />
              Full view
            </Button>
          </div>
        </div>
        <div className="harness-list-controls">
          <div className="flex flex-wrap items-center gap-1.5">
            {activeProject ? (
              <>
                <Button
                  variant={scope === "project" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setScope("project")}
                >
                  This project
                </Button>
                <Button
                  variant={scope === "all" ? "secondary" : "ghost"}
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
              variant={stateFilter === "closed" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setStateFilter("closed")}
            >
              Closed
            </Button>
            <Button
              variant={involvement === "assigned" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setInvolvement("assigned")}
            >
              Assigned
            </Button>
            <Button
              variant={involvement === "mentioned" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setInvolvement("mentioned")}
            >
              Mentioned
            </Button>
            <Button
              variant={involvement === "all" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setInvolvement("all")}
            >
              All
            </Button>
          </div>
          <div className="harness-search">
            <SearchIcon />
            <Input
              size="compact"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter issues…"
              aria-label="Filter issues"
            />
          </div>
        </div>
      </div>

      <div className="harness-scroll min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {list.error && rows.length === 0 ? (
          <div className="harness-empty">
            <p>{list.error}</p>
            <Button variant="outline" size="xs" onClick={list.retry}>
              Retry
            </Button>
          </div>
        ) : list.awaitingFirstAnswer && rows.length === 0 ? (
          <p className="p-3 text-center text-xs text-muted-foreground">Loading issues…</p>
        ) : rows.length === 0 ? (
          <div className="harness-empty">
            <CircleDotIcon className="size-5" />
            <p>No {stateFilter} issues found.</p>
          </div>
        ) : (
          rows.map(({ environmentId, issue }) => {
            const presentation = issueStatePresentation(issue.state);
            const StatusIcon = presentation.Icon;
            return (
              <button
                key={`${environmentId}:${issue.projectId}:${issue.tracker}:${issue.scope}:${issue.key}`}
                type="button"
                className="harness-choice"
                onClick={() =>
                  useRightPanelStore.getState().openIssue(threadRef, {
                    environmentId,
                    projectId: issue.projectId,
                    tracker: issue.tracker,
                    ...(issue.host ? { host: issue.host } : {}),
                    scope: issue.scope,
                    key: issue.key,
                    ...(issue.url ? { url: issue.url } : {}),
                  })
                }
              >
                <StatusIcon className={`size-4 shrink-0 ${presentation.toneClassName}`} />
                <span className="harness-list-row-body">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{issue.title}</span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      {/^\d+$/.test(issue.key) ? `#${issue.key}` : issue.key} · {issue.scope}
                    </span>
                  </span>
                  <span className="harness-list-row-meta shrink-0 font-mono text-xs text-muted-foreground">
                    {issue.tracker}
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
