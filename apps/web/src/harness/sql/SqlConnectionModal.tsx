/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import {
  CheckCircle2Icon,
  EyeIcon,
  EyeOffIcon,
  PlugZapIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import { deleteSqlConnection, saveSqlConnection, testSqlConnection } from "./sqlBridgeClient";
import type {
  SqlConnectionProfile,
  SqlConnectionSaveInput,
  SqlConnectionTestResult,
  SqlDriver,
  SqlEnvironment,
} from "./types";

export interface SqlConnectionModalProps {
  readonly open: boolean;
  readonly connection: SqlConnectionProfile | null;
  readonly onClose: () => void;
  readonly onSaved: (connection: SqlConnectionProfile) => void;
  readonly onDeleted: (id: string) => void;
}

function defaultPortForDriver(driver: SqlDriver): string {
  return driver === "mysql" ? "3306" : "5432";
}

function SqlConnectionForm({
  connection,
  onClose,
  onSaved,
  onDeleted,
}: Omit<SqlConnectionModalProps, "open">) {
  const isEditing = connection !== null;
  const [driver, setDriver] = useState<SqlDriver>(connection?.driver ?? "postgres");
  const [name, setName] = useState(connection?.name ?? "");
  const [environment, setEnvironment] = useState<SqlEnvironment>(
    connection?.environment ?? "local",
  );
  const [readOnly, setReadOnly] = useState(connection?.readOnly ?? false);
  const [host, setHost] = useState(connection?.host ?? "127.0.0.1");
  const [port, setPort] = useState(
    connection?.port !== undefined
      ? String(connection.port)
      : defaultPortForDriver(connection?.driver ?? "postgres"),
  );
  const [database, setDatabase] = useState(connection?.database ?? "");
  const [username, setUsername] = useState(connection?.username ?? "");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [filePath, setFilePath] = useState(connection?.filePath ?? "");
  const [sslEnabled, setSslEnabled] = useState(connection?.ssl?.enabled ?? false);
  const [sslRejectUnauthorized, setSslRejectUnauthorized] = useState(
    connection?.ssl?.rejectUnauthorized ?? true,
  );
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [testResult, setTestResult] = useState<SqlConnectionTestResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleDriverChange = (nextDriver: SqlDriver) => {
    setDriver(nextDriver);
    setTestResult(null);
    setErrorMessage(null);
    if (!isEditing || connection?.driver !== nextDriver) {
      setPort(defaultPortForDriver(nextDriver));
    }
  };

  const buildPayload = (): SqlConnectionSaveInput => {
    const parsedPort = Number(port.trim());
    const base = {
      ...(isEditing ? { id: connection.id } : {}),
      name: name.trim(),
      driver,
      environment,
      readOnly,
    };
    if (driver === "sqlite") {
      return {
        ...base,
        filePath: filePath.trim(),
        ...(database.trim() ? { database: database.trim() } : {}),
      };
    }
    return {
      ...base,
      host: host.trim(),
      ...(Number.isInteger(parsedPort) && parsedPort > 0 ? { port: parsedPort } : {}),
      ...(database.trim() ? { database: database.trim() } : {}),
      ...(username.trim() ? { username: username.trim() } : {}),
      ...(clearPassword ? { clearPassword: true } : password.length > 0 ? { password } : {}),
      ssl: {
        enabled: sslEnabled,
        rejectUnauthorized: sslRejectUnauthorized,
      },
    };
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setErrorMessage(null);
    try {
      const parsedPort = Number(port.trim());
      const trimmedHost = host.trim();
      const trimmedDb = database.trim();
      const trimmedUser = username.trim();
      const trimmedFilePath = filePath.trim();
      const baseTest = {
        ...(isEditing ? { id: connection.id } : {}),
        driver,
        name: name.trim() || "Test Connection",
        environment,
        readOnly,
      };
      const res = await testSqlConnection(
        driver === "sqlite"
          ? {
              ...baseTest,
              ...(trimmedFilePath ? { filePath: trimmedFilePath } : {}),
            }
          : {
              ...baseTest,
              ...(trimmedHost ? { host: trimmedHost } : {}),
              ...(Number.isInteger(parsedPort) && parsedPort > 0 ? { port: parsedPort } : {}),
              ...(trimmedDb ? { database: trimmedDb } : {}),
              ...(trimmedUser ? { username: trimmedUser } : {}),
              ...(password.length > 0 ? { password } : {}),
              ssl: {
                enabled: sslEnabled,
                rejectUnauthorized: sslRejectUnauthorized,
              },
            },
      );
      setTestResult(res);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Connection test failed.");
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      setErrorMessage("Connection name is required.");
      return;
    }
    if (driver === "sqlite" && !filePath.trim()) {
      setErrorMessage("SQLite file path is required.");
      return;
    }
    if (driver !== "sqlite" && !host.trim()) {
      setErrorMessage("Host is required.");
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    try {
      const res = await saveSqlConnection(buildPayload());
      toastManager.add({
        type: "success",
        title: isEditing ? "Connection updated" : "Connection created",
      });
      onSaved(res.connection);
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save connection.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!isEditing) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    setErrorMessage(null);
    try {
      await deleteSqlConnection(connection.id);
      toastManager.add({ type: "success", title: "Connection deleted" });
      onDeleted(connection.id);
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to delete connection.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isEditing ? "Edit Connection" : "New Connection"}</DialogTitle>
        <DialogDescription>
          Configure a local or remote database connection. Passwords are stored encrypted by the
          local bridge OS vault.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sql-conn-driver">Driver</Label>
              <Select
                value={driver}
                onValueChange={(val) => handleDriverChange((val ?? "postgres") as SqlDriver)}
              >
                <SelectTrigger id="sql-conn-driver">
                  <SelectValue>
                    {driver === "postgres"
                      ? "PostgreSQL"
                      : driver === "mysql"
                        ? "MySQL / MariaDB"
                        : "SQLite"}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="postgres">PostgreSQL</SelectItem>
                  <SelectItem value="mysql">MySQL / MariaDB</SelectItem>
                  <SelectItem value="sqlite">SQLite</SelectItem>
                </SelectPopup>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sql-conn-env">Environment</Label>
              <Select
                value={environment}
                onValueChange={(val) => setEnvironment((val ?? "local") as SqlEnvironment)}
              >
                <SelectTrigger id="sql-conn-env">
                  <SelectValue>
                    {environment === "local"
                      ? "Local"
                      : environment === "dev"
                        ? "Dev"
                        : environment === "staging"
                          ? "Staging"
                          : "Prod"}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="local">Local</SelectItem>
                  <SelectItem value="dev">Dev</SelectItem>
                  <SelectItem value="staging">Staging</SelectItem>
                  <SelectItem value="prod">Prod</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sql-conn-name">Name</Label>
            <Input
              id="sql-conn-name"
              placeholder="e.g. Local Analytics DB"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </div>

          {driver === "sqlite" ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sql-conn-filepath">File Path (.sqlite / .db)</Label>
              <Input
                id="sql-conn-filepath"
                font="mono"
                placeholder="C:\Users\name\data\app.sqlite"
                value={filePath}
                onChange={(event) => setFilePath(event.currentTarget.value)}
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <Label htmlFor="sql-conn-host">Host</Label>
                  <Input
                    id="sql-conn-host"
                    font="mono"
                    placeholder="127.0.0.1"
                    value={host}
                    onChange={(event) => setHost(event.currentTarget.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sql-conn-port">Port</Label>
                  <Input
                    id="sql-conn-port"
                    font="mono"
                    type="number"
                    value={port}
                    onChange={(event) => setPort(event.currentTarget.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sql-conn-db">Database</Label>
                  <Input
                    id="sql-conn-db"
                    font="mono"
                    placeholder={driver === "postgres" ? "postgres" : "appdb"}
                    value={database}
                    onChange={(event) => setDatabase(event.currentTarget.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sql-conn-user">Username</Label>
                  <Input
                    id="sql-conn-user"
                    font="mono"
                    placeholder={driver === "postgres" ? "postgres" : "root"}
                    value={username}
                    onChange={(event) => setUsername(event.currentTarget.value)}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="sql-conn-pass">Password</Label>
                  {isEditing && connection.hasPassword && !clearPassword ? (
                    <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                      <ShieldCheckIcon className="size-3" /> Saved securely in OS vault
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <Input
                      id="sql-conn-pass"
                      type={showPassword ? "text" : "password"}
                      disabled={clearPassword}
                      placeholder={
                        isEditing && connection.hasPassword && !clearPassword
                          ? "Leave blank to keep saved password"
                          : "Enter password"
                      }
                      value={password}
                      onChange={(event) => setPassword(event.currentTarget.value)}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                  </Button>
                </div>
                {isEditing && connection.hasPassword ? (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Checkbox
                      checked={clearPassword}
                      onCheckedChange={(checked) => {
                        setClearPassword(checked === true);
                        if (checked === true) setPassword("");
                      }}
                    />
                    Clear saved password on save
                  </label>
                ) : null}
              </div>

              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">Use SSL / TLS</span>
                  <Switch checked={sslEnabled} onCheckedChange={setSslEnabled} size="sm" />
                </div>
                {sslEnabled ? (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Checkbox
                      checked={sslRejectUnauthorized}
                      onCheckedChange={(checked) => setSslRejectUnauthorized(checked === true)}
                    />
                    Reject unauthorized certificates
                  </label>
                ) : null}
              </div>
            </>
          )}

          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={readOnly}
              onCheckedChange={(checked) => setReadOnly(checked === true)}
            />
            <span>Read-only connection (blocks writes and inline edits)</span>
          </label>

          {testResult ? (
            <div data-sql-success-banner>
              <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold">Connected in {testResult.latencyMs} ms</div>
                <div className="break-words text-2xs">
                  {testResult.serverVersion}
                  {testResult.database ? ` · db: ${testResult.database}` : ""}
                </div>
              </div>
            </div>
          ) : null}

          {errorMessage ? (
            <div data-sql-error-banner className="rounded-md border border-border">
              <span className="min-w-0 break-words">{errorMessage}</span>
            </div>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter className="justify-between">
        <div>
          {isEditing ? (
            <Button
              variant={confirmDelete ? "destructive" : "destructive-outline"}
              size="sm"
              disabled={deleting || saving}
              onClick={() => void handleDelete()}
            >
              <Trash2Icon /> {confirmDelete ? "Confirm Delete" : "Delete"}
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={testing || saving}
            onClick={() => void handleTest()}
          >
            <PlugZapIcon /> {testing ? "Testing..." : "Test Connection"}
          </Button>
          <Button variant="outline" size="sm" disabled={saving || deleting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={saving || deleting}
            onClick={() => void handleSave()}
          >
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

export function SqlConnectionModal(props: SqlConnectionModalProps) {
  const formKey = `${props.connection?.id ?? "new"}:${props.open ? "open" : "closed"}`;
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <SqlConnectionForm
          key={formKey}
          connection={props.connection}
          onClose={props.onClose}
          onSaved={props.onSaved}
          onDeleted={props.onDeleted}
        />
      </DialogPopup>
    </Dialog>
  );
}
