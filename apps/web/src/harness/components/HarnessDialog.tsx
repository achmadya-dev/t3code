/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import type { ReactNode } from "react";
import { XIcon } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";

export function HarnessDialog({
  title,
  icon,
  actions,
  size = "wide",
  onClose,
  children,
}: {
  title: string;
  icon: ReactNode;
  actions?: ReactNode;
  size?: "wide" | "board" | "session" | "picker";
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        bottomStickOnMobile={false}
        showCloseButton={false}
        className={cn(
          "overflow-hidden",
          size === "board" && "max-w-7xl",
          size === "wide" && "max-w-6xl",
          size === "session" && "max-w-3xl",
          size === "picker" && "max-w-lg",
        )}
      >
        <div className="harness-ui harness-dialog" data-harness-dialog={size} lang="en">
          <header className="harness-dialog-header">
            <span className="harness-ink shrink-0" aria-hidden>
              {icon}
            </span>
            <DialogTitle className="min-w-0 flex-1">{title}</DialogTitle>
            {actions}
            <DialogClose
              render={<Button variant="ghost" size="icon-sm" />}
              aria-label={`Close ${title}`}
            >
              <XIcon />
            </DialogClose>
          </header>
          {children}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
