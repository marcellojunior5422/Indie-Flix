import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";

export type MediaType = "videos" | "thumbnails";

const MB = 1024 * 1024;

export const MAX_SIZES: Record<MediaType, number> = {
  videos: 10 * 1024 * MB,
  thumbnails: 5 * MB,
};

// 10 GB / 64 MiB = 160 partes: longe do teto de 10.000 do S3 e acima do mínimo de 5 MiB.
export const PART_SIZE = 64 * MB;

const MIME_EXTENSIONS: Record<MediaType, Record<string, string>> = {
  videos: {
    "video/mp4": "mp4",
  },
  thumbnails: {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  },
};

const KEY_PATTERN =
  /^(?:videos\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4|thumbnails\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp))$/i;

export function isValidKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

export function buildKey(type: MediaType, mimeType: string): string {
  const extension = MIME_EXTENSIONS[type][mimeType];

  if (!extension) {
    throw new Error(`Formato não permitido para ${type}: ${mimeType}`);
  }

  return `${type}/${randomUUID()}.${extension}`;
}

export type UploadValidation =
  | { ok: true; type: MediaType; contentType: string; size: number }
  | { ok: false; status: 400 | 413 | 415; error: string };

function isMediaType(value: unknown): value is MediaType {
  return value === "videos" || value === "thumbnails";
}

// Recebe o corpo cru do pedido (fronteira de confiança): nada é assumido sobre os tipos.
export function validateUpload(input: {
  type: unknown;
  contentType: unknown;
  size: unknown;
}): UploadValidation {
  const { type, contentType, size } = input;

  if (!isMediaType(type)) {
    return { ok: false, status: 400, error: "Tipo de arquivo inválido." };
  }

  if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) {
    return {
      ok: false,
      status: 400,
      error: "Não é possível armazenar um arquivo vazio.",
    };
  }

  if (typeof contentType !== "string" || !MIME_EXTENSIONS[type][contentType]) {
    return {
      ok: false,
      status: 415,
      error: "Formato de arquivo não permitido.",
    };
  }

  if (size > MAX_SIZES[type]) {
    return {
      ok: false,
      status: 413,
      error: "O arquivo ultrapassa o limite permitido.",
    };
  }

  return { ok: true, type, contentType, size };
}

// shortcut: interface do armazenamento local, mantida só até a T7 remover local-storage.ts.
export interface StorageService {
  save(file: File, type: MediaType): Promise<string>;
  saveStream(
    source: Readable,
    type: MediaType,
    mimeType: string,
    maxBytes: number,
  ): Promise<string>;
  getAbsolutePath(key: string): string;
  delete(key: string): Promise<void>;
}
