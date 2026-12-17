import { NextResponse } from "next/server";
import sharp from "sharp";
import { canWatchMovie } from "@/lib/movies/movie-policy";
import { requireSession, type UserRole } from "@/lib/permissions";
import { getMovieByMediaKey } from "@/lib/queries/queries";
import { getObjectBytes, presignGet } from "@/lib/storage/s3";
import { isValidKey } from "@/lib/storage/storage";

const COVER_MAX_WIDTH = 640;

function notFound() {
  // 404 também para "sem permissão": não revela que o filme existe.
  return NextResponse.json({ error: "Mídia não encontrada." }, { status: 404 });
}

async function optimizedCover(key: string) {
  return sharp(await getObjectBytes(key))
    .rotate()
    .resize({ width: COVER_MAX_WIDTH, withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer();
}

type RouteContext = {
  params: Promise<{ key: string[] }>;
};

export async function GET(_request: Request, { params }: RouteContext) {
  // Fora do try: o redirect para /login do Next funciona lançando uma exceção.
  const session = await requireSession();

  try {
    const { key } = await params;
    const mediaKey = key.join("/");

    if (!isValidKey(mediaKey)) {
      return notFound();
    }

    const movie = await getMovieByMediaKey(mediaKey);
    const role = session.user.role;
    const canWatch =
      movie !== null &&
      typeof role === "string" &&
      canWatchMovie({
        role: role as UserRole,
        status: movie.status,
        isOwner: movie.creatorId === session.user.id,
      });

    if (!canWatch) {
      return notFound();
    }

    if (mediaKey.startsWith("videos/")) {
      // O player segue o redirect e pede trechos (Range) direto ao S3.
      const response = NextResponse.redirect(await presignGet(mediaKey), 302);
      // A URL expira em 1 h: o navegador não pode reaproveitar este redirect.
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }

    return new NextResponse(new Uint8Array(await optimizedCover(mediaKey)), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Erro ao entregar mídia:", error);
    return notFound();
  }
}
