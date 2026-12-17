import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ROLES } from "@/lib/roles";
import { presignPut } from "@/lib/storage/s3";
import { buildKey, validateUpload } from "@/lib/storage/storage";

// Só capas: o arquivo vai do navegador direto ao S3; aqui só se valida e assina.
// Vídeos usam /api/media/multipart.
export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      return NextResponse.json(
        { error: "Você precisa estar autenticado para enviar arquivos." },
        { status: 401 },
      );
    }

    if (
      session.user.role !== ROLES.FILMMAKER &&
      session.user.role !== ROLES.ADMIN
    ) {
      return NextResponse.json(
        { error: "Você não tem permissão para enviar arquivos." },
        { status: 403 },
      );
    }

    const body: unknown = await request.json().catch(() => null);
    const input = (body ?? {}) as Record<string, unknown>;

    if (input.type !== "thumbnails") {
      return NextResponse.json(
        { error: "Tipo de arquivo inválido." },
        { status: 400 },
      );
    }

    const upload = validateUpload({
      type: input.type,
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
    const uploadUrl = await presignPut(key, upload.contentType);

    return NextResponse.json(
      { key, type: upload.type, uploadUrl },
      { status: 201 },
    );
  } catch (error) {
    console.error("Erro ao preparar upload da capa:", error);

    return NextResponse.json(
      { error: "Não foi possível realizar o upload do arquivo." },
      { status: 500 },
    );
  }
}
