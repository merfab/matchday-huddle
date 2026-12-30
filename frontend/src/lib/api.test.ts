import { afterEach, describe, expect, it, vi } from "vitest";

import { getMatchDetail, streamChat } from "./api";

function respondWith(response: Response) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
}

const encoder = new TextEncoder();

function sseResponse(chunks: (string | Uint8Array)[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) =>
        controller.enqueue(
          typeof chunk === "string" ? encoder.encode(chunk) : chunk,
        ),
      );
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

async function runChat(chunks: (string | Uint8Array)[], events: string[] = []) {
  respondWith(sseResponse(chunks));
  await streamChat([{ role: "user", content: "hi" }], {
    onDelta: (text) => events.push(`delta:${text}`),
    onStatus: (tool) => events.push(`status:${tool}`),
    onDone: () => events.push("done"),
  });
  return events;
}

const frame = (payload: object) => `data: ${JSON.stringify(payload)}\n\n`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("streamChat", () => {
  it("dispatches each event type to its handler", async () => {
    const events = await runChat([
      frame({ type: "status", tool: "get_standings" }),
      frame({ type: "delta", content: "Arsenal " }),
      frame({ type: "delta", content: "lead." }),
      frame({ type: "done" }),
    ]);
    expect(events).toEqual([
      "status:get_standings",
      "delta:Arsenal ",
      "delta:lead.",
      "done",
    ]);
  });

  it("throws on an error event after delivering earlier text", async () => {
    const events: string[] = [];
    await expect(
      runChat(
        [
          frame({ type: "delta", content: "Partial" }),
          frame({ type: "error", message: "Statto is unavailable" }),
          frame({ type: "delta", content: "never shown" }),
        ],
        events,
      ),
    ).rejects.toThrow("Statto is unavailable");
    expect(events).toEqual(["delta:Partial"]);
  });

  it("reassembles events split mid-character and mid-separator", async () => {
    const bytes = encoder.encode(
      frame({ type: "delta", content: "Mbappé" }) + frame({ type: "done" }),
    );
    const accent = bytes.indexOf(0xc3);
    const separator = bytes.indexOf(0x0a);
    const events = await runChat([
      bytes.slice(0, accent + 1),
      bytes.slice(accent + 1, separator + 1),
      bytes.slice(separator + 1),
    ]);
    expect(events).toEqual(["delta:Mbappé", "done"]);
  });

  it("handles several events in one chunk", async () => {
    const events = await runChat([
      frame({ type: "delta", content: "a" }) +
        frame({ type: "delta", content: "b" }),
    ]);
    expect(events).toEqual(["delta:a", "delta:b"]);
  });

  it("skips malformed events and keeps reading", async () => {
    const events = await runChat([
      "data: {not json\n\n",
      ": keep-alive\n\n",
      frame({ type: "done" }),
    ]);
    expect(events).toEqual(["done"]);
  });

  it("throws the backend's reason when the request fails", async () => {
    respondWith(
      Response.json({ detail: "Service not ready" }, { status: 503 }),
    );
    await expect(streamChat([], { onDelta: () => {} })).rejects.toThrow(
      "Service not ready",
    );
  });
});

describe("API errors", () => {
  it("shows the backend's detail", async () => {
    respondWith(
      Response.json(
        { detail: "Football data unavailable. Try again shortly." },
        { status: 500 },
      ),
    );
    await expect(getMatchDetail(1)).rejects.toThrow(
      "Football data unavailable. Try again shortly.",
    );
  });

  it("falls back when the body is not JSON", async () => {
    respondWith(new Response("<html>Bad Gateway</html>", { status: 502 }));
    await expect(getMatchDetail(1)).rejects.toThrow(
      "Failed to fetch match detail",
    );
  });

  it("falls back when the detail is empty or not text", async () => {
    for (const detail of ["  ", [{ msg: "field required" }]]) {
      respondWith(Response.json({ detail }, { status: 422 }));
      await expect(getMatchDetail(1)).rejects.toThrow(
        "Failed to fetch match detail",
      );
    }
  });
});
