/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import { CheckIcon, CopyIcon, SendIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "../../components/ui/button";
import { InputGroup, InputGroupAddon } from "../../components/ui/input-group";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { DEFAULT_COORDINATOR, useHarnessStore } from "../harnessStore";

export function useMessageDraft(key: string) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const value = drafts[key] ?? "";
  const setValue = (text: string) => setDrafts((previous) => ({ ...previous, [key]: text }));
  return { value, setValue };
}

export function HarnessMessage({
  value,
  setValue,
  busy,
  onSend,
  placeholder,
  leadingActions,
}: {
  value: string;
  setValue: (text: string) => void;
  busy: boolean;
  onSend: () => void;
  placeholder?: string;
  leadingActions?: ReactNode;
}) {
  const coordinator = useHarnessStore((s) => s.coordinator);
  const pick = useHarnessStore((s) => s.openCoordinatorPicker);
  if (!coordinator) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {leadingActions}
        <Button variant="outline" size="sm" className="flex-1" onClick={() => pick()}>
          Connect {DEFAULT_COORDINATOR} to send
        </Button>
      </div>
    );
  }
  return (
    <form
      className="harness-composer min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && value.trim()) onSend();
      }}
    >
      <InputGroup>
        <Textarea
          unstyled
          size="sm"
          value={value}
          disabled={busy}
          aria-label={`Message for ${coordinator.alias}`}
          placeholder={placeholder ?? `Write to ${coordinator.alias}…`}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <InputGroupAddon align="block-end">
          <div className="flex min-w-0 items-center gap-1.5">
            {leadingActions ?? (
              <span className="hidden truncate text-2xs text-muted-foreground sm:inline">
                Enter to send · Shift+Enter newline
              </span>
            )}
          </div>
          <Button
            type="submit"
            variant="default"
            size="xs"
            disabled={busy || !value.trim()}
            aria-label={`Send to ${coordinator.alias}`}
          >
            <SendIcon />
            Send
          </Button>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}

export function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toastManager.add({
        type: "error",
        title: "Could not copy",
        description: "Select the text and copy it manually.",
      });
    }
  };
  return (
    <Button
      variant="ghost-muted"
      size="icon-xs"
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      onClick={() => void copy()}
    >
      {copied ? <CheckIcon className="text-update" /> : <CopyIcon />}
    </Button>
  );
}
