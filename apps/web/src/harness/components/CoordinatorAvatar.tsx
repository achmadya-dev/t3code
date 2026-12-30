import { useState } from "react";
import portrait from "../assets/karina.png";
import { DEFAULT_COORDINATOR, useHarnessStore } from "../harnessStore";

export function CoordinatorAvatar({
  alias,
  previewSrc,
}: {
  readonly alias: string;
  readonly previewSrc?: string | null | undefined;
}) {
  const storedAvatar = useHarnessStore((s) => s.coordinatorAvatarDataUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const customSrc = previewSrc !== undefined ? previewSrc : storedAvatar;
  const isKarina = alias.trim().toLowerCase() === DEFAULT_COORDINATOR.toLowerCase();
  const imgSrc = customSrc || (isKarina ? portrait : null);
  return (
    <span className="harness-avatar" aria-hidden>
      {imgSrc && failedSrc !== imgSrc ? (
        <img
          src={imgSrc}
          data-custom={customSrc ? "true" : undefined}
          width={640}
          height={640}
          alt=""
          draggable={false}
          onError={() => setFailedSrc(imgSrc)}
        />
      ) : (
        Array.from(alias)[0]?.toUpperCase()
      )}
    </span>
  );
}
