/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { useNavigate } from "@tanstack/react-router";
import { InboxIcon, PlayIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import {
  buildIssueDelegatePrompt,
  buildPrDelegatePrompt,
  sendMessageToCoordinator,
} from "../coordinatorBridge";
import { useHarnessStore } from "../harnessStore";
import { HarnessMessage, useMessageDraft } from "./HarnessMessage";

export type SendToCoordinatorTarget =
  | {
      readonly kind: "issue";
      readonly key: string;
      readonly title: string;
      readonly repository?: string;
      readonly projectTitle?: string;
      readonly url?: string;
    }
  | {
      readonly kind: "pull-request";
      readonly repository: string;
      readonly number: number;
      readonly title: string;
      readonly headBranch?: string;
      readonly baseBranch?: string;
      readonly url?: string;
    };

export function SendToCoordinatorBar({ target }: { readonly target: SendToCoordinatorTarget }) {
  const coordinator = useHarnessStore((state) => state.coordinator);
  const coordinatorSettings = useHarnessStore((state) => state.coordinatorSettings);
  const maxWorkers = useHarnessStore((state) => state.maxWorkers);
  const addInboxItem = useHarnessStore((state) => state.addInboxItem);
  const openSpawnWorker = useHarnessStore((state) => state.openSpawnWorker);
  const navigate = useNavigate();

  const [sending, setSending] = useState(false);

  const targetLabel =
    target.kind === "issue"
      ? `${target.repository ?? target.projectTitle ?? "issue"}#${target.key}`
      : `${target.repository}#${target.number}`;

  const message = useMessageDraft(`${target.kind}:${targetLabel}`);
  const handleSend = async (customText?: string) => {
    const body = (customText ?? message.value).trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const policy = { maxWorkers, settings: coordinatorSettings };
      const prompt =
        target.kind === "issue"
          ? buildIssueDelegatePrompt(target, body, policy)
          : buildPrDelegatePrompt(target, body, policy);
      const res = await sendMessageToCoordinator(prompt);
      if (res.ok && !customText) message.setValue("");
    } finally {
      setSending(false);
    }
  };

  const handleAddToInbox = () => {
    addInboxItem({
      title: `${target.kind === "issue" ? "Issue" : "PR"} ${targetLabel}: ${target.title}`,
      ask:
        target.kind === "issue"
          ? "Decide whether a worker should handle this issue or defer it."
          : "Decide the next action for this pull request.",
      category: target.kind === "pull-request" ? "review" : "todo",
      urgency: "today",
      source: target.kind === "pull-request" ? "Pull Request" : "Issue",
      links: target.url ? [{ label: targetLabel, url: target.url }] : [],
      ...(target.kind === "issue" && target.projectTitle
        ? { projectName: target.projectTitle }
        : {}),
    });
    toastManager.add({ type: "success", title: "Added to Inbox" });
    void navigate({ to: "/inbox" });
  };

  const workActionPrompt =
    coordinatorSettings.delegationMode === "plan-first"
      ? "Have the relevant project worker propose a plan first and wait for approval before making edits."
      : coordinatorSettings.delegationMode === "research-only"
        ? "Have the relevant project worker investigate and report findings without making code edits."
        : "Have the relevant project worker implement this until it is ready for review (no external push/PR before approval).";

  return (
    <section className="harness-ui mt-4 space-y-2 border-t pt-3" lang="en">
      <div className="flex flex-wrap items-center gap-1.5">
        {coordinator && (
          <>
            <span className="me-1 text-xs text-muted-foreground">Ask {coordinator.alias}</span>
            <Button
              variant="outline"
              size="xs"
              disabled={sending}
              onClick={() => void handleSend(workActionPrompt)}
            >
              Work on this
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={sending}
              onClick={() =>
                void handleSend("Review and summarize this item along with recommended next steps.")
              }
            >
              Review & summarize
            </Button>
          </>
        )}
        <Button
          variant="outline"
          size="xs"
          onClick={() => {
            const title =
              target.kind === "issue"
                ? `Issue #${target.key}: ${target.title}`
                : `PR #${target.number}: ${target.title}`;
            const brief =
              target.kind === "issue"
                ? `Resolve issue ${targetLabel}: ${target.title}`
                : `Review and address PR ${targetLabel}: ${target.title}${
                    target.headBranch ? ` (branch ${target.headBranch})` : ""
                  }`;
            openSpawnWorker({
              title,
              brief,
              projectName:
                target.kind === "issue"
                  ? (target.projectTitle ?? target.repository ?? "")
                  : (target.repository.split("/").at(-1) ?? target.repository),
              sourceLabel: `${target.kind === "pull-request" ? "PR" : "Issue"} ${targetLabel}`,
              ...(target.url ? { url: target.url } : {}),
            });
          }}
        >
          <PlayIcon />
          Spawn worker
        </Button>
        <Button variant="ghost" size="xs" onClick={handleAddToInbox}>
          <InboxIcon />
          Save to Inbox
        </Button>
      </div>
      <HarnessMessage
        {...message}
        busy={sending}
        placeholder={`Write a note about ${targetLabel}…`}
        onSend={() => void handleSend()}
      />
    </section>
  );
}
