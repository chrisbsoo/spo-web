const WAKE_TIMEOUT_MS = 100_000;
const WAKE_POLL_INTERVAL_MS = 5_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getSpoToolsBaseUrl(): string {
  const baseUrl = process.env.SPO_TOOLS_URL;
  if (!baseUrl) {
    throw new Error("SPO_TOOLS_URL environment variable is not set");
  }
  return baseUrl.replace(/\/+$/, "");
}

/**
 * SnapDeploy's free tier serves a 503 HTML "Container is Sleeping" page and
 * expects the caller to trigger `POST /api/public/wake/<subdomain>` before
 * retrying. A plain server-side fetch does not execute that page's JS, so
 * spo-web has to do the wake-and-poll itself.
 */
function getWakeUrl(baseUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  if (!url.hostname.endsWith(".snapdeploy.app")) {
    return null;
  }
  const subdomain = url.hostname.split(".")[0];
  if (!subdomain) {
    return null;
  }
  return `https://snapdeploy.dev/api/public/wake/${encodeURIComponent(subdomain)}`;
}

async function isSnapDeployWakePage(response: Response): Promise<boolean> {
  if (response.status !== 503) {
    return false;
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html")) {
    return false;
  }
  try {
    const body = await response.clone().text();
    return /Waking up your container|Container is Sleeping/i.test(body);
  } catch {
    return false;
  }
}

async function triggerWake(baseUrl: string): Promise<void> {
  const wakeUrl = getWakeUrl(baseUrl);
  if (!wakeUrl) {
    return;
  }
  try {
    const response = await fetch(wakeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
    });
    if (!response.ok) {
      console.error(`SnapDeploy wake request failed with status ${response.status}`);
    }
  } catch (error) {
    console.error("SnapDeploy wake request failed:", error);
  }
}

async function waitUntilHealthy(baseUrl: string): Promise<boolean> {
  const deadline = Date.now() + WAKE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(WAKE_POLL_INTERVAL_MS);
    try {
      const response = await fetch(`${baseUrl}/health`, {
        method: "GET",
        cache: "no-store",
      });
      if (response.ok) {
        return true;
      }
    } catch {
      // Still booting — keep polling until the deadline.
    }
  }
  return false;
}

/**
 * Check whether spo-tools is currently warm or still waking, without
 * triggering a wake. Used by the UI's in-flight status poller.
 */
export async function getSpoToolsStatus(): Promise<"awake" | "waking"> {
  const baseUrl = getSpoToolsBaseUrl();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4_000);
  try {
    const response = await fetch(`${baseUrl}/health`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.ok) {
      return "awake";
    }
    return "waking";
  } catch {
    return "waking";
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch a path on spo-tools, transparently waking a sleeping SnapDeploy free
 * container and retrying once it is healthy.
 */
export async function fetchSpoTools(path: string, init?: RequestInit): Promise<Response> {
  const baseUrl = getSpoToolsBaseUrl();
  const url = `${baseUrl}${path}`;

  let response = await fetch(url, init);
  if (!(await isSnapDeployWakePage(response))) {
    return response;
  }

  await triggerWake(baseUrl);
  const healthy = await waitUntilHealthy(baseUrl);
  if (!healthy) {
    return response;
  }

  response = await fetch(url, init);
  return response;
}
