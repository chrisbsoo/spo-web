import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchSpoTools, getSpoToolsStatus } from "../lib/spo-tools-http";

const BASE_URL = "https://spo-tools.containers.snapdeploy.app";

function wakePage(): Response {
  return new Response(
    "<html><head><title>Waking up your container...</title></head><body>Container is Sleeping</body></html>",
    { status: 503, headers: { "Content-Type": "text/html" } },
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("fetchSpoTools", () => {
  it("wakes a sleeping SnapDeploy container, polls health, then retries", async () => {
    vi.useFakeTimers();
    vi.stubEnv("SPO_TOOLS_URL", BASE_URL);

    const fetchMock = vi.fn<typeof fetch>();
    fetchMock
      .mockResolvedValueOnce(wakePage())
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "STARTING" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(new Response("sleeping", { status: 503 }))
      .mockResolvedValueOnce(new Response('{"status":"ok"}', { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const pending = fetchSpoTools("/optimize", { method: "POST", body: "{}" });
    await vi.advanceTimersByTimeAsync(10_000);
    const response = await pending;

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      `${BASE_URL}/optimize`,
      "https://snapdeploy.dev/api/public/wake/spo-tools",
      `${BASE_URL}/health`,
      `${BASE_URL}/health`,
      `${BASE_URL}/optimize`,
    ]);
  });

  it("reports awake when spo-tools /health responds 200", async () => {
    vi.stubEnv("SPO_TOOLS_URL", BASE_URL);

    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(new Response('{"status":"ok"}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getSpoToolsStatus()).resolves.toBe("awake");
    expect(fetchMock).toHaveBeenCalledWith(
      `${BASE_URL}/health`,
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
  });

  it("reports waking when /health is unavailable or returns a wake page", async () => {
    vi.stubEnv("SPO_TOOLS_URL", BASE_URL);

    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(wakePage());
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(getSpoToolsStatus()).resolves.toBe("waking");
    await expect(getSpoToolsStatus()).resolves.toBe("waking");
  });

  it("returns a non-wake 503 immediately without calling the wake API", async () => {
    vi.stubEnv("SPO_TOOLS_URL", BASE_URL);

    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "service unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await fetchSpoTools("/optimize", { method: "POST", body: "{}" });

    expect(response.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
