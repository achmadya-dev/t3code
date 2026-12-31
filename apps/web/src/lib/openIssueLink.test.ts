import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  openIssue: vi.fn(),
  navigate: vi.fn(),
  panelHosts: new Map<unknown, unknown>(),
}));
const environmentId = EnvironmentId.make("env");
const issuesPanelRef = { environmentId: "issues", threadId: "issues" };
const pullsPanelRef = { environmentId: "pulls", threadId: "pulls" };
const inboxPanelRef = { environmentId: "inbox", threadId: "inbox" };

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate }));
vi.mock("../components/issue/issueListPreferences", () => ({
  readIssueListPreferences: () => ({}),
}));
vi.mock("../rightPanelStore", () => ({
  ISSUES_PANEL_REF: issuesPanelRef,
  PULL_REQUESTS_PANEL_REF: pullsPanelRef,
  rightPanelHostRef: (ref: unknown) => state.panelHosts.get(ref) ?? ref,
  useRightPanelStore: { getState: () => ({ openIssue: state.openIssue }) },
}));
vi.mock("../rpc/atomRegistry", () => ({
  appAtomRegistry: {
    get: () => new Map([[environmentId, { environment: { capabilities: { issues: true } } }]]),
  },
}));
vi.mock("../state/server", () => ({
  environmentServerConfigsAtom: {},
}));
vi.mock("../state/entities", () => ({
  readProjects: () => [
    {
      id: ProjectId.make("project"),
      environmentId,
      repositoryIdentity: {
        canonicalKey: "github.com/owner/repo",
        provider: SourceControlProviderKind.make("github"),
        displayName: "owner/repo",
        owner: "owner",
        name: "repo",
      },
    },
  ],
}));

const { useOpenIssueLink } = await import("./openIssueLink");

const url = "https://github.com/owner/repo/issues/1";
const threadRef = { environmentId, threadId: ThreadId.make("thread") };

function setup() {
  state.openIssue.mockReset();
  state.navigate.mockReset();
  state.panelHosts.clear();
}

function click(modifiers: { altKey?: boolean; shiftKey?: boolean } = {}) {
  return {
    metaKey: false,
    ctrlKey: false,
    ...modifiers,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
}

describe("useOpenIssueLink", () => {
  it("opens a plain click on a bound repository's issue beside the thread", () => {
    setup();
    const event = click();
    expect(useOpenIssueLink(threadRef)(event, url)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(state.openIssue).toHaveBeenCalledWith(
      threadRef,
      expect.objectContaining({ tracker: "github", scope: "owner/repo", key: "1" }),
    );
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("opens an issue clicked inside a side chat in its host thread panel", () => {
    setup();
    const sideChatRef = { environmentId, threadId: ThreadId.make("side-chat") };
    state.panelHosts.set(sideChatRef, threadRef);
    const event = click();
    expect(useOpenIssueLink(sideChatRef)(event, url)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(state.openIssue).toHaveBeenCalledWith(
      threadRef,
      expect.objectContaining({ tracker: "github", scope: "owner/repo", key: "1" }),
    );
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("opens in the shared Issues page panel and navigates when no panel is provided", () => {
    setup();
    vi.stubGlobal("window", { location: { pathname: "/workflows" } });
    try {
      const event = click();
      expect(useOpenIssueLink()(event, url, environmentId)).toBe(true);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(state.openIssue).toHaveBeenCalledWith(
        issuesPanelRef,
        expect.objectContaining({
          environmentId,
          tracker: "github",
          scope: "owner/repo",
          key: "1",
        }),
      );
      expect(state.navigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/issues" }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens inline in a page panel such as Inbox without navigating away", () => {
    setup();
    const event = click();
    expect(
      useOpenIssueLink(undefined, inboxPanelRef as unknown as typeof threadRef)(
        event,
        url,
        environmentId,
      ),
    ).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(state.openIssue).toHaveBeenCalledWith(
      inboxPanelRef,
      expect.objectContaining({
        environmentId,
        tracker: "github",
        scope: "owner/repo",
        key: "1",
      }),
    );
    expect(state.navigate).not.toHaveBeenCalled();
  });
});
