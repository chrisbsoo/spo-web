"use client";

import { useEffect, useState } from "react";

const ESTIMATED_WAKE_SECONDS = 90;
const STATUS_POLL_MS = 4_000;

type BackendState = "checking" | "waking" | "awake";

interface RequestTimerProps {
  /** What the backend is computing once it is awake, e.g. "Optimising". */
  label: string;
  className?: string;
}

/**
 * In-flight status for requests that may hit a sleeping `spo-tools` container.
 *
 * SnapDeploy does not expose real wake progress, so the remaining-time figure
 * is an estimate against the documented ~90s wake window. The backend state
 * itself is real: we poll `/api/backend/status`, which checks spo-tools'
 * `/health` endpoint, so the UI switches from "waking" to "awake" as soon as
 * the container actually responds.
 */
export function RequestTimer({ label, className = "" }: RequestTimerProps) {
  const [elapsed, setElapsed] = useState(0);
  const [backendState, setBackendState] = useState<BackendState>("checking");

  useEffect(() => {
    const id = setInterval(() => {
      setElapsed((seconds) => seconds + 1);
    }, 1_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let pollId: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const response = await fetch("/api/backend/status", { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`Status check failed with ${response.status}`);
        }
        const body = (await response.json()) as { state?: string };
        if (!cancelled) {
          setBackendState(body.state === "awake" ? "awake" : "waking");
        }
      } catch {
        if (!cancelled) {
          setBackendState((prev) => (prev === "awake" ? prev : "waking"));
        }
      }
      if (!cancelled) {
        pollId = setTimeout(poll, STATUS_POLL_MS);
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (pollId) clearTimeout(pollId);
    };
  }, []);

  const remaining = Math.max(0, ESTIMATED_WAKE_SECONDS - elapsed);
  const progress = Math.min(100, (elapsed / ESTIMATED_WAKE_SECONDS) * 100);
  const overEstimate = backendState === "waking" && remaining === 0;

  let message: string;
  if (backendState === "awake") {
    message = `Backend awake — ${label.toLowerCase()}… ${elapsed}s elapsed`;
  } else if (overEstimate) {
    message = `Still waking the backend — taking longer than the ~${ESTIMATED_WAKE_SECONDS}s estimate (${elapsed}s elapsed)`;
  } else if (backendState === "waking") {
    message = `Backend waking from sleep — ~${remaining}s remaining (${elapsed}s elapsed)`;
  } else {
    message = `Waiting for the backend… ${elapsed}s elapsed`;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-md border border-border bg-surface-raised px-3 py-2 text-xs text-muted ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <span>{message}</span>
      </div>
      {backendState !== "awake" && (
        <div
          role="progressbar"
          aria-label="Estimated backend wake progress"
          aria-valuemin={0}
          aria-valuemax={ESTIMATED_WAKE_SECONDS}
          aria-valuenow={Math.min(elapsed, ESTIMATED_WAKE_SECONDS)}
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-accent/15"
        >
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}
    </div>
  );
}
