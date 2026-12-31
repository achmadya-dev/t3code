import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { useNavigate } from "@tanstack/react-router";

import { readIssueListPreferences } from "../components/issue/issueListPreferences";
import { readPullRequestListPreferences } from "../components/pullRequest/pullRequestListPreferences";
import { useRightPanelStore } from "../rightPanelStore";
import type { HarnessIssueRef, HarnessPullRequestRef } from "./types";

type NavigateFn = ReturnType<typeof useNavigate>;

export function openHarnessPullRequest(
  navigate: NavigateFn,
  pr: HarnessPullRequestRef,
  panelThreadRef?: ScopedThreadRef | null,
): void {
  if (panelThreadRef) {
    useRightPanelStore.getState().openPullRequest(panelThreadRef, {
      environmentId: pr.environmentId,
      projectId: pr.projectId,
      ...(pr.host ? { host: pr.host } : {}),
      repository: pr.repository,
      number: pr.number,
      url: pr.url,
    });
    return;
  }
  void navigate({
    to: "/pull-requests",
    search: {
      ...readPullRequestListPreferences(),
      state: "all",
      involvement: "all",
      environmentId: undefined,
      projectId: undefined,
      selectedEnvironmentId: pr.environmentId,
      selectedProjectId: pr.projectId,
      ...(pr.host ? { selectedHost: pr.host } : {}),
      repository: pr.repository,
      number: pr.number,
      selectedUrl: pr.url,
    },
  });
}

export function openHarnessIssue(
  navigate: NavigateFn,
  issue: HarnessIssueRef,
  panelThreadRef?: ScopedThreadRef | null,
): void {
  if (panelThreadRef) {
    useRightPanelStore.getState().openIssue(panelThreadRef, {
      environmentId: issue.environmentId,
      projectId: issue.projectId,
      tracker: issue.tracker,
      host: issue.host,
      scope: issue.scope,
      key: issue.key,
      url: issue.url,
    });
    return;
  }
  void navigate({
    to: "/issues",
    search: {
      ...readIssueListPreferences(),
      status: "all",
      who: "all",
      hideProjects: undefined,
      selectedEnvironmentId: issue.environmentId,
      selectedProjectId: issue.projectId,
      selectedHost: issue.host,
      tracker: issue.tracker,
      scope: issue.scope,
      key: issue.key,
    },
  });
}
