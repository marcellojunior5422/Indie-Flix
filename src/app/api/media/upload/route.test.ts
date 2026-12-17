import { beforeEach, expect, test, vi } from "vitest";

// A rota só é testada na fronteira: sessão e S3 são dublês, as regras são as reais (storage.ts).
const getSession = vi.fn();
const presignPut = vi.fn();

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }));
vi.mock("@/lib/storage/s3", () => ({ presignPut }));

const { POST } = await import("./route");

const MB = 1024 * 1024;
const SIGNED_URL = "https://bucket-teste.s3.amazonaws.com/assinada";

function asRole(role: string) {
  getSession.mockResolvedValue({ user: { id: "u1", role } });
}

function request(body: unknown) {
  return new Request("http://localhost/api/media/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const validCover = { type: "thumbnails", contentType: "image/webp", size: MB };

beforeEach(() => {
  getSession.mockReset();
  presignPut.mockReset();
  presignPut.mockResolvedValue(SIGNED_URL);
  asRole("FILMMAKER");
});

test("STOR-01 capa válida devolve chave thumbnails e URL de PUT", async () => {
  const response = await POST(request(validCover));
  const body = await response.json();

  expect(response.status).toBe(201);
  expect(body.type).toBe("thumbnails");
  expect(body.key).toMatch(/^thumbnails\/[0-9a-f-]{36}\.webp$/);
  expect(body.uploadUrl).toBe(SIGNED_URL);
  expect(presignPut).toHaveBeenCalledWith(body.key, "image/webp");
});

test("STOR-04 capa acima de 5 MB responde 413", async () => {
  const response = await POST(request({ ...validCover, size: 5 * MB + 1 }));

  expect(response.status).toBe(413);
  expect((await response.json()).error).toBe(
    "O arquivo ultrapassa o limite permitido.",
  );
  expect(presignPut).not.toHaveBeenCalled();
});

test("STOR-05 capa com tipo não permitido responde 415", async () => {
  const response = await POST(
    request({ ...validCover, contentType: "image/gif" }),
  );

  expect(response.status).toBe(415);
  expect(presignPut).not.toHaveBeenCalled();
});

test("STOR-06 capa com tamanho 0 responde 400", async () => {
  const response = await POST(request({ ...validCover, size: 0 }));

  expect(response.status).toBe(400);
  expect(presignPut).not.toHaveBeenCalled();
});

test("STOR-07 upload de capa sem sessão responde 401", async () => {
  getSession.mockResolvedValue(null);

  const response = await POST(request(validCover));

  expect(response.status).toBe(401);
  expect(presignPut).not.toHaveBeenCalled();
});

test("STOR-08 espectador no upload de capa responde 403", async () => {
  asRole("USER");

  const response = await POST(request(validCover));

  expect(response.status).toBe(403);
  expect(presignPut).not.toHaveBeenCalled();
});

test("admin também pode enviar capa", async () => {
  asRole("ADMIN");

  expect((await POST(request(validCover))).status).toBe(201);
});

test("rota de capa recusa vídeo e corpo que não é JSON com 400", async () => {
  const video = await POST(
    request({ type: "videos", contentType: "video/mp4", size: MB }),
  );
  const broken = await POST(request("isto não é json"));

  expect(video.status).toBe(400);
  expect(broken.status).toBe(400);
  expect(presignPut).not.toHaveBeenCalled();
});

test("falha do S3 responde 500 sem expor o erro", async () => {
  presignPut.mockRejectedValue(new Error("detalhe interno da AWS"));
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  const response = await POST(request(validCover));
  const body = await response.json();

  expect(response.status).toBe(500);
  expect(JSON.stringify(body)).not.toContain("detalhe interno");
  consoleError.mockRestore();
});
