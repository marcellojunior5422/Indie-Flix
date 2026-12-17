import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ROLES } from "@/lib/roles";

// Mesma porta para capa e vídeo: devolve a resposta de erro (401/403) ou null se pode enviar.
export async function authorizeUpload(): Promise<NextResponse | null> {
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

  return null;
}
