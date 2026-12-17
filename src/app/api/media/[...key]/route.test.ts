import { S3Client } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { beforeEach, expect, test, vi } from "vitest";

// Dublês só onde há rede ou banco: sessão e consulta do filme. O S3 é o módulo real,
// com variáveis falsas: assinar é local, e só o envio de comandos é simulado.
const requireSession = vi.fn();
const getMovieByMediaKey = vi.fn();

vi.mock("@/lib/permissions", () => ({ requireSession }));
vi.mock("@/lib/queries/queries", () => ({ getMovieByMediaKey }));

vi.stubEnv("AWS_S3_BUCKET", "bucket-teste");
vi.stubEnv("AWS_REGION", "us-east-1");
vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIATESTE");
vi.stubEnv("AWS_SECRET_ACCESS_KEY", "segredo-de-teste");

const send = vi.spyOn(S3Client.prototype, "send");
const { GET } = await import("./route");

const UUID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
const VIDEO = `videos/${UUID}.mp4`;
const COVER = `thumbnails/${UUID}.png`;

function as(role: string, id = "u1") {
  requireSession.mockResolvedValue({ user: { id, role } });
}

function movie(status: string, creatorId = "outro") {
  getMovieByMediaKey.mockResolvedValue({ id: "m1", status, creatorId });
}

function get(key: string) {
  return GET(new Request(`http://localhost/api/media/${key}`), {
    params: Promise.resolve({ key: key.split("/") }),
  });
}

async function png(width: number) {
  return new Uint8Array(
    await sharp({
      create: {
        width,
        height: Math.round(width * 1.5),
        channels: 3,
        background: { r: 200, g: 40, b: 40 },
      },
    })
      .png()
      .toBuffer(),
  );
}

function s3Returns(bytes: Uint8Array) {
  send.mockResolvedValue({
    Body: { transformToByteArray: async () => bytes },
  } as never);
}

beforeEach(() => {
  requireSession.mockReset();
  getMovieByMediaKey.mockReset();
  send.mockReset();
  as("USER");
  movie("PUBLISHED");
});

test("PLAY-01 vídeo permitido responde 302 para URL assinada de 3600 s", async () => {
  const response = await get(VIDEO);
  const location = new URL(response.headers.get("location") ?? "");

  expect(response.status).toBe(302);
  expect(location.pathname).toBe(`/${VIDEO}`);
  expect(location.searchParams.get("X-Amz-Expires")).toBe("3600");
  expect(location.searchParams.get("x-id")).toBe("GetObject");
  expect(getMovieByMediaKey).toHaveBeenCalledWith(VIDEO);
  // O vídeo não passa pelo servidor: nenhum comando foi enviado ao S3.
  expect(send).not.toHaveBeenCalled();
});

test("o redirect do vídeo não é guardado em cache", async () => {
  const response = await get(VIDEO);

  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("PLAY-03 capa sai em image/webp com no máximo 640 px", async () => {
  s3Returns(await png(1200));

  const response = await get(COVER);
  const image = await sharp(
    Buffer.from(await response.arrayBuffer()),
  ).metadata();

  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/webp");
  expect(image.format).toBe("webp");
  expect(image.width).toBe(640);
  expect(image.height).toBe(960);
});

test("capa menor que 640 px não é ampliada", async () => {
  s3Returns(await png(300));

  const response = await get(COVER);
  const image = await sharp(
    Buffer.from(await response.arrayBuffer()),
  ).metadata();

  expect(image.format).toBe("webp");
  expect(image.width).toBe(300);
});

test("PLAY-04 usuário sem permissão recebe 404", async () => {
  for (const status of ["PENDING_REVIEW", "BANNED"]) {
    movie(status);

    expect((await get(VIDEO)).status, status).toBe(404);
    expect((await get(COVER)).status, status).toBe(404);
  }
  expect(send).not.toHaveBeenCalled();
});

test("cineasta dono e admin assistem filme ainda não publicado", async () => {
  as("FILMMAKER", "dono");
  movie("PENDING_REVIEW", "dono");
  expect((await get(VIDEO)).status).toBe(302);

  as("FILMMAKER", "outro-cineasta");
  expect((await get(VIDEO)).status).toBe(404);

  as("ADMIN", "admin");
  movie("BANNED", "dono");
  expect((await get(VIDEO)).status).toBe(302);
});

test("mídia sem filme cadastrado responde 404", async () => {
  getMovieByMediaKey.mockResolvedValue(null);

  expect((await get(VIDEO)).status).toBe(404);
  expect(send).not.toHaveBeenCalled();
});

test("PLAY-05 chave fora do formato responde 404 sem consultar o S3", async () => {
  for (const key of [
    `videos/../${UUID}.mp4`,
    `videos/${UUID}.png`,
    `outra-pasta/${UUID}.mp4`,
    "videos/nao-e-uuid.mp4",
  ]) {
    expect((await get(key)).status, key).toBe(404);
  }
  expect(getMovieByMediaKey).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("capa ausente no S3 responde 404", async () => {
  send.mockRejectedValue(
    Object.assign(new Error("The specified key does not exist."), {
      name: "NoSuchKey",
    }),
  );
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  expect((await get(COVER)).status).toBe(404);
  consoleError.mockRestore();
});
