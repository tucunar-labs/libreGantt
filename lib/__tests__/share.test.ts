import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  extractShareHash,
  validateGanttData,
} from "../share";
import type { GanttData } from "../types";

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function makeRichProject(): GanttData {
  const tasks = Array.from({ length: 12 }, (_, idx) => ({
    id: `task-${idx + 1}`,
    name: `Workstream deliverable phase ${idx + 1}`,
    start: `2026-03-${String((idx % 20) + 1).padStart(2, "0")}`,
    end: `2026-03-${String((idx % 20) + 4).padStart(2, "0")}`,
    progress: (idx * 10) % 101,
    parentId: idx === 0 ? null : "task-1",
    dependencies: idx > 1 ? [`task-${idx}`] : [],
    color: "#1E3A5F",
    notes: "Repeated description text to ensure deflate compression wins over raw base64.",
    budget: 2500 + idx * 100,
    hideLabel: idx % 2 === 0,
  }));
  return {
    project: {
      name: "Compressed Roadmap",
      description: "Read-only share link test project",
      startDate: "2026-03-01",
    },
    tasks,
    order: tasks.map((t) => t.id),
  };
}

describe("share encoding/decoding", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips a larger project with v1z. deflate-raw compression", async () => {
    const project = makeRichProject();
    const encoded = await encodeSharePayload(project);
    expect(encoded.startsWith("v1z.")).toBe(true);

    const decoded = await decodeSharePayload(encoded);
    expect(decoded).toEqual(project);
  });

  it("falls back to v1. raw base64url when CompressionStream is unavailable", async () => {
    const project = makeRichProject();
    vi.stubGlobal("CompressionStream", undefined);

    const encoded = await encodeSharePayload(project);
    expect(encoded.startsWith("v1.")).toBe(true);

    const decoded = await decodeSharePayload(encoded);
    expect(decoded).toEqual(project);
  });

  it("decodes an explicit v1. payload and returns null for v1z. when DecompressionStream is unavailable", async () => {
    const project: GanttData = {
      project: { name: "Tiny", startDate: "2026-01-01" },
      tasks: [
        {
          id: "t1",
          name: "Kickoff",
          start: "2026-01-01",
          end: "2026-01-02",
          progress: 50,
          parentId: null,
          dependencies: [],
        },
      ],
      order: ["t1"],
    };

    const rawEncoded = `v1.${toBase64Url(JSON.stringify(project))}`;
    expect(await decodeSharePayload(rawEncoded)).toEqual(project);

    const compressedEncoded = await encodeSharePayload(makeRichProject());
    expect(compressedEncoded.startsWith("v1z.")).toBe(true);
    vi.stubGlobal("DecompressionStream", undefined);
    expect(await decodeSharePayload(compressedEncoded)).toBeNull();
  });

  it("uses v1. when compressed output is not smaller than raw UTF-8", async () => {
    const tiny: GanttData = {
      project: { name: "A", startDate: "2026-01-01" },
      tasks: [],
      order: [],
    };
    class IncompressibleStream {
      writable: WritableStream<Uint8Array>;
      readable: ReadableStream<Uint8Array>;
      constructor() {
        let controller!: ReadableStreamDefaultController<Uint8Array>;
        this.readable = new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
          },
        });
        this.writable = new WritableStream<Uint8Array>({
          write(chunk) {
            const expanded = new Uint8Array(chunk.byteLength + 1);
            expanded.set(chunk);
            controller.enqueue(expanded);
          },
          close() {
            controller.close();
          },
        });
      }
    }
    vi.stubGlobal("CompressionStream", IncompressibleStream);
    const encoded = await encodeSharePayload(tiny);
    expect(encoded.startsWith("v1.")).toBe(true);
    expect(await decodeSharePayload(encoded)).toEqual(tiny);
  });

  it("rejects empty, unknown-prefix, oversized, corrupt, and schema-invalid payloads", async () => {
    expect(await decodeSharePayload("")).toBeNull();
    expect(await decodeSharePayload("v2.abc")).toBeNull();
    expect(await decodeSharePayload(`v1.${"a".repeat(250_000)}`)).toBeNull();
    expect(await decodeSharePayload("v1.%%%not-base64%%%")).toBeNull();
    expect(await decodeSharePayload("v1z.not-valid-deflate-data")).toBeNull();
    expect(await decodeSharePayload(`v1.${toBase64Url("{bad json")}`)).toBeNull();
    expect(
      await decodeSharePayload(`v1.${toBase64Url(JSON.stringify({ project: {} }))}`),
    ).toBeNull();
  });
});

describe("extractShareHash and buildShareUrl", () => {
  it("extracts share payloads from URL hashes", () => {
    expect(extractShareHash("#share=v1.abc")).toBe("v1.abc");
    expect(extractShareHash("#share=  v1z.xyz  ")).toBe("v1z.xyz");
    expect(extractShareHash("#share=   ")).toBeNull();
    expect(extractShareHash("#other=v1.abc")).toBeNull();
    expect(extractShareHash("")).toBeNull();
  });

  it("builds a clean share URL replacing any existing fragment", () => {
    expect(buildShareUrl("https://example.com/app#old", "v1z.abc")).toBe(
      "https://example.com/app#share=v1z.abc",
    );
    expect(buildShareUrl("https://example.com/app", "v1.xyz")).toBe(
      "https://example.com/app#share=v1.xyz",
    );
  });
});

describe("validateGanttData", () => {
  it("normalizes order, clamps progress, copies dependencies, and strips unknown fields", () => {
    const input = {
      project: {
        name: "Demo",
        description: "Desc",
        startDate: "2026-04-01",
        extraProjectField: true,
      },
      tasks: [
        {
          id: "t1",
          name: "One",
          start: "2026-04-01",
          end: "2026-04-02",
          progress: 150,
          parentId: null,
          dependencies: [],
          extraTaskField: "ignored",
        },
        {
          id: "t2",
          name: "Two",
          start: "2026-04-03",
          end: "2026-04-04",
          progress: -25,
          parentId: "t1",
          dependencies: ["t1"],
          collapsed: false,
          budget: 100,
          hideLabel: true,
        },
      ],
      order: ["unknown", 42, "t2", "t2"],
      extraRoot: "ignored",
    };

    const validated = validateGanttData(input);
    expect(validated).toEqual({
      project: {
        name: "Demo",
        description: "Desc",
        startDate: "2026-04-01",
      },
      tasks: [
        {
          id: "t1",
          name: "One",
          start: "2026-04-01",
          end: "2026-04-02",
          progress: 100,
          parentId: null,
          dependencies: [],
        },
        {
          id: "t2",
          name: "Two",
          start: "2026-04-03",
          end: "2026-04-04",
          progress: 0,
          parentId: "t1",
          dependencies: ["t1"],
          collapsed: false,
          budget: 100,
          hideLabel: true,
        },
      ],
      order: ["t2", "t1"],
    });

    // Dependencies array must be cloned, not aliased
    expect(validated?.tasks[1].dependencies).not.toBe(input.tasks[1].dependencies);
  });

  it("rejects malformed project or task shapes", () => {
    const validTask = {
      id: "t1",
      name: "One",
      start: "2026-04-01",
      end: "2026-04-02",
      progress: 50,
      parentId: null,
      dependencies: [],
    };
    const validProject = { name: "Demo", startDate: "2026-04-01" };

    expect(validateGanttData(null)).toBeNull();
    expect(validateGanttData("str")).toBeNull();
    expect(validateGanttData({ project: null, tasks: [] })).toBeNull();
    expect(validateGanttData({ project: { name: 1, startDate: "2026-04-01" }, tasks: [] })).toBeNull();
    expect(validateGanttData({ project: { name: "Demo", startDate: "04/01/2026" }, tasks: [] })).toBeNull();
    expect(validateGanttData({ project: { ...validProject, description: 123 }, tasks: [] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: "nope" })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, id: "" }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, start: "2026-4-1" }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, end: "bad" }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, progress: Number.NaN }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, parentId: 123 }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, dependencies: [123] }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, budget: Number.POSITIVE_INFINITY }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, collapsed: "yes" }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, hideLabel: 1 }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, color: 99 }] })).toBeNull();
    expect(validateGanttData({ project: validProject, tasks: [{ ...validTask, notes: {} }] })).toBeNull();
  });
});
