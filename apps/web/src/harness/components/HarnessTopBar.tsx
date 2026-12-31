/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ISSUE_LIST_MAX_EXCLUDED_PROJECTS } from "@t3tools/contracts/issue";
import { useNavigate } from "@tanstack/react-router";
import {
  CircleDotIcon,
  DatabaseIcon,
  EllipsisIcon,
  GitGraphIcon,
  PanelRightIcon,
} from "lucide-react";
import { memo } from "react";

import { readIssueListPreferences } from "../../components/issue/issueListPreferences";
import { PullRequestGlyph } from "../../components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../../components/pullRequest/pullRequestListPreferences";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { useRightPanelStore } from "../../rightPanelStore";
import { useProjects } from "../../state/entities";
import { useHarnessStore } from "../harnessStore";

const PullRequestIcon = PullRequestGlyph.pullRequest;

export const HarnessTopBar = memo(function HarnessTopBar({
  activeThreadRef,
  activeProject,
  isServerThread,
}: {
  activeThreadRef: ScopedThreadRef;
  activeProject: EnvironmentProject | null;
  isServerThread: boolean;
}) {
  const navigate = useNavigate();
  const projects = useProjects();
  const open = useHarnessStore((s) => s.openOverlay);

  const openPullRequests = () => {
    const base = readPullRequestListPreferences();
    if (activeProject && !activeProject.isScratch) {
      void navigate({
        to: "/pull-requests",
        search: {
          ...base,
          environmentId: activeProject.environmentId,
          projectId: activeProject.id,
        },
      });
      return;
    }
    void navigate({ to: "/pull-requests", search: base });
  };

  const openIssues = () => {
    const base = readIssueListPreferences();
    if (activeProject) {
      const hideProjects: Array<readonly [EnvironmentId, ProjectId]> = [];
      for (const project of projects) {
        if (project.archivedAt) continue;
        if (
          project.environmentId === activeProject.environmentId &&
          project.id === activeProject.id
        ) {
          continue;
        }
        hideProjects.push([project.environmentId, project.id]);
        if (hideProjects.length >= ISSUE_LIST_MAX_EXCLUDED_PROJECTS) break;
      }
      void navigate({
        to: "/issues",
        search: {
          ...base,
          hideProjects: hideProjects.length > 0 ? hideProjects : undefined,
        },
      });
      return;
    }
    void navigate({ to: "/issues", search: base });
  };

  return (
    <nav
      className="harness-ui harness-tools"
      data-harness-topbar
      aria-label="Thread and repository tools"
      lang="en"
    >
      <SharedTooltipTrigger
        label={activeProject ? `Pull requests (${activeProject.title})` : "Pull requests"}
        render={
          <button
            type="button"
            className="harness-nav harness-tools-prs"
            onClick={openPullRequests}
          />
        }
      >
        <PullRequestIcon />
        <span>PRs</span>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label={activeProject ? `Issues (${activeProject.title})` : "Issues"}
        render={
          <button type="button" className="harness-nav harness-tools-issues" onClick={openIssues} />
        }
      >
        <CircleDotIcon />
        <span>Issues</span>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label="Git Graph"
        render={
          <button
            type="button"
            className="harness-nav harness-tools-git"
            onClick={() => open("git-graph", { threadRef: activeThreadRef })}
          />
        }
      >
        <GitGraphIcon />
        <span>Git</span>
      </SharedTooltipTrigger>
      {isServerThread ? (
        <SharedTooltipTrigger
          label="Thread detail"
          render={
            <button
              type="button"
              className="harness-nav harness-panel-toggle"
              aria-label="Open thread detail"
              onClick={() => open("worker", { threadRef: activeThreadRef })}
            />
          }
        >
          <PanelRightIcon />
          <span>Details</span>
        </SharedTooltipTrigger>
      ) : null}
      <span className="harness-tools-overflow">
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                className="harness-icon"
                aria-label="More thread and repo tools"
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={openPullRequests}>
              <PullRequestIcon /> Pull requests
            </MenuItem>
            <MenuItem onClick={openIssues}>
              <CircleDotIcon /> Issues
            </MenuItem>
            <MenuItem onClick={() => open("git-graph", { threadRef: activeThreadRef })}>
              <GitGraphIcon /> Git Graph
            </MenuItem>
            <MenuItem
              onClick={() => useRightPanelStore.getState().open(activeThreadRef, "harness-sql")}
            >
              <DatabaseIcon /> SQL Editor
            </MenuItem>
            {isServerThread ? (
              <MenuItem onClick={() => open("worker", { threadRef: activeThreadRef })}>
                <PanelRightIcon /> Thread detail
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      </span>
    </nav>
  );
});
