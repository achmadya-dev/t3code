/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import {
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { toastManager } from "../../components/ui/toast";
import { getBridgeBaseUrl } from "../localBridgeClient";
import {
  clearSqlBridgeToken,
  fetchSqlCapabilities,
  getSqlBridgeToken,
  isSqlAuthError,
  setSqlBridgeToken,
} from "./sqlBridgeClient";
import type { SqlCapabilities } from "./types";

const DEFAULT_TOKEN_PATH = "$env:LOCALAPPDATA\\t3-harness-bridge\\bridge.token";

export interface SqlBridgeAuthCardProps {
  readonly status: "offline" | "auth-required" | "connected";
  readonly tokenPath?: string | null;
  readonly errorMessage?: string | null;
  readonly compact?: boolean;
  readonly onConnected: (capabilities: SqlCapabilities) => void;
  readonly onRetry: () => void;
}

export function SqlBridgeAuthCard({
  status,
  tokenPath,
  errorMessage,
  compact = false,
  onConnected,
  onRetry,
}: SqlBridgeAuthCardProps) {
  const [tokenInput, setTokenInput] = useState(getSqlBridgeToken);
  const [showToken, setShowToken] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const resolvedTokenPath = tokenPath || DEFAULT_TOKEN_PATH;
  const psCommand = `Get-Content "${resolvedTokenPath}" | Set-Clipboard`;
  const bridgeUrl = getBridgeBaseUrl();

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(psCommand);
      toastManager.add({ type: "success", title: "PowerShell command copied" });
    } catch {
      toastManager.add({ type: "error", title: "Could not copy command" });
    }
  };

  const handleVerify = async () => {
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setVerifyError("Paste the bridge token before verifying.");
      return;
    }
    setVerifying(true);
    setVerifyError(null);
    try {
      const caps = await fetchSqlCapabilities({ tokenOverride: trimmed });
      setSqlBridgeToken(trimmed);
      toastManager.add({ type: "success", title: "SQL bridge connected" });
      onConnected(caps);
    } catch (err) {
      if (isSqlAuthError(err)) {
        setVerifyError("Token rejected by bridge. Copy the current token file content and retry.");
      } else {
        setVerifyError(err instanceof Error ? err.message : "Unable to verify bridge token.");
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleClear = () => {
    clearSqlBridgeToken();
    setTokenInput("");
    setVerifyError(null);
    toastManager.add({ type: "info", title: "Saved bridge token cleared" });
  };

  const body = (
    <div data-sql-auth-card={compact ? undefined : ""} className="flex flex-col gap-4">
      <div className="flex items-start gap-2.5">
        {status === "offline" ? (
          <ShieldAlertIcon className="mt-0.5 size-5 shrink-0 text-destructive" />
        ) : (
          <KeyRoundIcon className="mt-0.5 size-5 shrink-0 text-primary" />
        )}
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">
            {status === "offline"
              ? "Local SQL Bridge Offline"
              : status === "connected"
                ? "Bridge Token Settings"
                : "SQL Bridge Token Required"}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {status === "offline"
              ? `Could not reach ${bridgeUrl}. Start the local t3-harness-bridge process and click Retry.`
              : `All /api/sql/* requests require the token stored at ${resolvedTokenPath}.`}
          </p>
        </div>
      </div>

      {errorMessage ? (
        <div data-sql-error-banner className="rounded-md border border-border">
          <span className="min-w-0 break-words">{errorMessage}</span>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label>Copy token command (PowerShell)</Label>
        <div className="flex items-center gap-1.5">
          <pre data-sql-code-block className="min-w-0 flex-1 overflow-x-auto py-1.5 text-2xs">
            {psCommand}
          </pre>
          <Button variant="outline" size="xs" onClick={() => void handleCopyCommand()}>
            <CopyIcon /> Copy
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="sql-bridge-token-input">Bridge Token</Label>
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <Input
              id="sql-bridge-token-input"
              font="mono"
              type={showToken ? "text" : "password"}
              placeholder="Paste token from bridge.token..."
              value={tokenInput}
              onChange={(event) => setTokenInput(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleVerify();
              }}
            />
          </div>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={showToken ? "Hide token" : "Show token"}
            onClick={() => setShowToken((prev) => !prev)}
          >
            {showToken ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        </div>
      </div>

      {verifyError ? (
        <div data-sql-error-banner className="rounded-md border border-border">
          <span className="min-w-0 break-words">{verifyError}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCwIcon /> Retry
          </Button>
          {tokenInput ? (
            <Button variant="ghost-muted" size="sm" onClick={handleClear}>
              <Trash2Icon /> Clear Token
            </Button>
          ) : null}
        </div>
        <Button
          variant="default"
          size="sm"
          disabled={verifying}
          onClick={() => void handleVerify()}
        >
          {verifying ? "Verifying..." : "Verify & Connect"}
        </Button>
      </div>
    </div>
  );

  if (compact) return body;

  return (
    <div className="scrollbar-gutter-both flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
      {body}
    </div>
  );
}
