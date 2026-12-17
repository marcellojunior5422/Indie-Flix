import { NextResponse } from "next/server";
import { authorizeUpload } from "@/lib/media/authorize-upload";
import {
  abortMultipart,
  completeMultipart,
  createMultipart,
  ObjectTooLargeError,
} from "@/lib/storage/s3";
import { buildKey, isValidKey, validateUpload } from "@/lib/storage/storage";

type Input = Record<string, unknown>;
type Part = { PartNumber: number; ETag: string };

// O S3 numera partes de 1 a 10.000.
const MAX_PART_NUMBER = 10_000;

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

function isVideoKey(key: unknown): key is string {
  return (
    typeof key === "string" && key.startsWith("videos/") && isValidKey(key)
  );
}

function isUploadId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isPartList(value: unknown): value is Part[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (part) =>
        Number.isInteger(part?.PartNumber) &&
        part.PartNumber >= 1 &&
        part.PartNumber <= MAX_PART_NUMBER &&
        typeof part.ETag === "string" &&
        part.ETag.length > 0,
    )
  );
}

async function create(input: Input) {
  const upload = validateUpload({
    type: "videos",
    contentType: input.contentType,
    size: input.size,
  });

  if (!upload.ok) {
    return NextResponse.json(
      { error: upload.error },
      { status: upload.status },
    );
  }

  const key = buildKey(upload.type, upload.contentType);
  const { uploadId, urls } = await createMultipart(
    key,
    upload.contentType,
    upload.size,
  );

  return NextResponse.json({ key, uploadId, urls }, { status: 201 });
}

async function complete(input: Input) {
  const { key, uploadId, parts } = input;

  if (!isVideoKey(key) || !isUploadId(uploadId) || !isPartList(parts)) {
    return badRequest("Pedido de conclusão inválido.");
  }

  try {
    await completeMultipart(key, uploadId, parts);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      return NextResponse.json(
        { error: "O arquivo ultrapassa o limite permitido." },
        { status: 413 },
      );
    }
    throw error;
  }

  return NextResponse.json({ key });
}

async function abort(input: Input) {
  const { key, uploadId } = input;

  if (!isVideoKey(key) || !isUploadId(uploadId)) {
    return badRequest("Pedido de cancelamento inválido.");
  }

  await abortMultipart(key, uploadId);

  return NextResponse.json({ ok: true });
}

const ACTIONS: Record<string, (input: Input) => Promise<NextResponse>> = {
  create,
  complete,
  abort,
};

// Vídeo em partes: o navegador envia cada parte direto ao S3; esta rota só abre,
// conclui ou cancela o upload. Capas usam /api/media/upload.
export async function POST(request: Request) {
  try {
    const denied = await authorizeUpload();

    if (denied) {
      return denied;
    }

    const body: unknown = await request.json().catch(() => null);
    const input = (body ?? {}) as Input;
    const action =
      typeof input.action === "string" && Object.hasOwn(ACTIONS, input.action)
        ? ACTIONS[input.action]
        : undefined;

    if (!action) {
      return badRequest("Ação de upload inválida.");
    }

    return await action(input);
  } catch (error) {
    console.error("Erro no upload do vídeo em partes:", error);

    return NextResponse.json(
      { error: "Não foi possível realizar o upload do arquivo." },
      { status: 500 },
    );
  }
}
