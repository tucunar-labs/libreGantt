import type { GanttData, Task } from "./types";

const HASH_PREFIX = "#share=";
const COMPRESSED_PREFIX = "v1z.";
const RAW_PREFIX = "v1.";
const MAX_ENCODED_LEN = 250_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const normalized = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function readStreamToBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function compressDeflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const cs = new CompressionStream("deflate-raw");
    const writer = cs.writable.getWriter();
    await writer.write(input as BufferSource);
    await writer.close();
    return await readStreamToBytes(cs.readable);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    await writer.write(input as BufferSource);
    await writer.close();
    return await readStreamToBytes(ds.readable);
  } catch {
    return null;
  }
}

function isValidTask(v: unknown): v is Task {
  if (!v || typeof v !== "object") return false;
  const t = v as Record<string, unknown>;
  if (typeof t.id !== "string" || !t.id) return false;
  if (typeof t.name !== "string") return false;
  if (typeof t.start !== "string" || !ISO_DATE_RE.test(t.start)) return false;
  if (typeof t.end !== "string" || !ISO_DATE_RE.test(t.end)) return false;
  if (typeof t.progress !== "number" || !Number.isFinite(t.progress)) return false;
  if (t.parentId !== null && typeof t.parentId !== "string") return false;
  if (!Array.isArray(t.dependencies) || !t.dependencies.every((d) => typeof d === "string")) {
    return false;
  }
  if (t.color !== undefined && typeof t.color !== "string") return false;
  if (t.collapsed !== undefined && typeof t.collapsed !== "boolean") return false;
  if (t.notes !== undefined && typeof t.notes !== "string") return false;
  if (t.budget !== undefined && (typeof t.budget !== "number" || !Number.isFinite(t.budget))) {
    return false;
  }
  if (t.hideLabel !== undefined && typeof t.hideLabel !== "boolean") return false;
  return true;
}

export function validateGanttData(raw: unknown): GanttData | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.project || typeof obj.project !== "object") return null;
  const proj = obj.project as Record<string, unknown>;
  if (typeof proj.name !== "string") return null;
  if (typeof proj.startDate !== "string" || !ISO_DATE_RE.test(proj.startDate)) return null;
  if (proj.description !== undefined && typeof proj.description !== "string") return null;

  if (!Array.isArray(obj.tasks) || !obj.tasks.every(isValidTask)) return null;

  const taskIds = new Set(obj.tasks.map((t) => t.id));
  const rawOrder: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(obj.order)) {
    for (const id of obj.order) {
      if (typeof id === "string" && taskIds.has(id) && !seen.has(id)) {
        rawOrder.push(id);
        seen.add(id);
      }
    }
  }
  for (const t of obj.tasks) {
    if (!seen.has(t.id)) {
      rawOrder.push(t.id);
      seen.add(t.id);
    }
  }

  return {
    project: {
      name: proj.name,
      ...(typeof proj.description === "string" ? { description: proj.description } : {}),
      startDate: proj.startDate,
    },
    tasks: obj.tasks.map((t) => ({
      id: t.id,
      name: t.name,
      start: t.start,
      end: t.end,
      progress: Math.max(0, Math.min(100, t.progress)),
      parentId: t.parentId,
      dependencies: [...t.dependencies],
      ...(t.color !== undefined ? { color: t.color } : {}),
      ...(t.collapsed !== undefined ? { collapsed: t.collapsed } : {}),
      ...(t.notes !== undefined ? { notes: t.notes } : {}),
      ...(t.budget !== undefined ? { budget: t.budget } : {}),
      ...(t.hideLabel !== undefined ? { hideLabel: t.hideLabel } : {}),
    })),
    order: rawOrder,
  };
}

/**
 * Encode `GanttData` into a URL-safe hash payload (local-first, no backend).
 * Uses `deflate-raw` when supported, falling back to plain base64url JSON.
 */
export async function encodeSharePayload(data: GanttData): Promise<string> {
  const json = JSON.stringify({
    project: data.project,
    tasks: data.tasks,
    order: data.order,
  });
  const utf8 = new TextEncoder().encode(json);
  const compressed = await compressDeflateRaw(utf8);
  if (compressed && compressed.byteLength < utf8.byteLength) {
    return COMPRESSED_PREFIX + bytesToBase64Url(compressed);
  }
  return RAW_PREFIX + bytesToBase64Url(utf8);
}

/**
 * Decode and strictly validate a share hash payload created by `encodeSharePayload`.
 * Returns `null` if malformed, unsupported, or oversized.
 */
export async function decodeSharePayload(encoded: string): Promise<GanttData | null> {
  if (!encoded || encoded.length > MAX_ENCODED_LEN) return null;
  try {
    let bytes: Uint8Array | null = null;
    if (encoded.startsWith(COMPRESSED_PREFIX)) {
      const compressed = base64UrlToBytes(encoded.slice(COMPRESSED_PREFIX.length));
      bytes = await decompressDeflateRaw(compressed);
    } else if (encoded.startsWith(RAW_PREFIX)) {
      bytes = base64UrlToBytes(encoded.slice(RAW_PREFIX.length));
    } else {
      return null;
    }
    if (!bytes) return null;
    const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed = JSON.parse(json);
    return validateGanttData(parsed);
  } catch {
    return null;
  }
}

export function extractShareHash(hash: string): string | null {
  if (!hash.startsWith(HASH_PREFIX)) return null;
  const payload = hash.slice(HASH_PREFIX.length).trim();
  return payload.length > 0 ? payload : null;
}

export function buildShareUrl(baseUrl: string, encoded: string): string {
  const cleanBase = baseUrl.split("#")[0];
  return `${cleanBase}${HASH_PREFIX}${encoded}`;
}
