import { beforeEach, expect, test, vi } from "vitest";

const getSession = vi.fn();
const createMultipart = vi.fn();
const completeMultipart = vi.fn();
const abortMultipart = vi.fn();

class ObjectTooLargeError extends Error {}

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }));
vi.mock("@/lib/storage/s3", () => ({
  createMultipart,
  completeMultipart,
  abortMultipart,
  ObjectTooLargeError,
}));

const { POST } = await import("./route");

const MiB = 1024 * 1024;
const GB = 1024 * MiB;
const KEY = "videos/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b.mp4";
const PARTS = [
  { PartNumber: 1, ETag: '"a"' },
  { PartNumber: 2, ETag: '"b"' },
];

function asRole(role: string) {
  getSession.mockResolvedValue({ user: { id: "u1", role } });
}

function request(body: unknown) {
  return new Request("http://localhost/api/media/multipart", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const create = (extra: Record<string, unknown> = {}) =>
  request({
    action: "create",
    contentType: "video/mp4",
    size: 200 * MiB,
    ...extra,
  });
const complete = (extra: Record<string, unknown> = {}) =>
  request({
    action: "complete",
    key: KEY,
    uploadId: "upload-1",
    parts: PARTS,
    ...extra,
  });
const abort = () =>
  request({ action: "abort", key: KEY, uploadId: "upload-1" });

function s3WasNotCalled() {
  expect(createMultipart).not.toHaveBeenCalled();
  expect(completeMultipart).not.toHaveBeenCalled();
  expect(abortMultipart).not.toHaveBeenCalled();
}

beforeEach(() => {
  for (const mock of [
    getSession,
    createMultipart,
    completeMultipart,
    abortMultipart,
  ]) {
    mock.mockReset();
  }
  createMultipart.mockResolvedValue({
    uploadId: "upload-1",
    urls: ["https://s3/p1", "https://s3/p2", "https://s3/p3", "https://s3/p4"],
  });
  completeMultipart.mockResolvedValue({ size: 200 * MiB });
  abortMultipart.mockResolvedValue(undefined);
  asRole("FILMMAKER");
});

test("STOR-02 vídeo válido devolve chave videos e uma URL por parte", async () => {
  const response = await POST(create());
  const body = await response.json();

  expect(response.status).toBe(201);
  expect(body.key).toMatch(/^videos\/[0-9a-f-]{36}\.mp4$/);
  expect(body.uploadId).toBe("upload-1");
  expect(body.urls).toHaveLength(4);
  expect(createMultipart).toHaveBeenCalledWith(
    body.key,
    "video/mp4",
    200 * MiB,
  );
});

test("STOR-04 vídeo acima de 10 GB responde 413", async () => {
  const response = await POST(create({ size: 10 * GB + 1 }));

  expect(response.status).toBe(413);
  expect((await response.json()).error).toBe(
    "O arquivo ultrapassa o limite permitido.",
  );
  s3WasNotCalled();
});

test("STOR-05 vídeo com tipo não permitido responde 415", async () => {
  const response = await POST(create({ contentType: "video/webm" }));

  expect(response.status).toBe(415);
  s3WasNotCalled();
});

test("STOR-06 vídeo com tamanho 0 responde 400", async () => {
  const response = await POST(create({ size: 0 }));

  expect(response.status).toBe(400);
  s3WasNotCalled();
});

test("STOR-07 upload de vídeo sem sessão responde 401", async () => {
  getSession.mockResolvedValue(null);

  for (const pending of [create(), complete(), abort()]) {
    expect((await POST(pending)).status).toBe(401);
  }
  s3WasNotCalled();
});

test("STOR-08 espectador no upload de vídeo responde 403", async () => {
  asRole("USER");

  for (const pending of [create(), complete(), abort()]) {
    expect((await POST(pending)).status).toBe(403);
  }
  s3WasNotCalled();
});

test("complete conclui o upload e devolve a chave", async () => {
  const response = await POST(complete());

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ key: KEY });
  expect(completeMultipart).toHaveBeenCalledWith(KEY, "upload-1", PARTS);
});

test("STOR-11 objeto final acima de 10 GB é apagado e responde 413", async () => {
  // Apagar é feito por completeMultipart (provado em s3.test.ts); aqui, a tradução para 413.
  completeMultipart.mockRejectedValue(new ObjectTooLargeError());

  const response = await POST(complete());

  expect(response.status).toBe(413);
  expect((await response.json()).error).toBe(
    "O arquivo ultrapassa o limite permitido.",
  );
});

test("abort descarta o upload e responde 200", async () => {
  const response = await POST(abort());

  expect(response.status).toBe(200);
  expect(abortMultipart).toHaveBeenCalledWith(KEY, "upload-1");
});

test("ação desconhecida ou corpo inválido responde 400", async () => {
  const unknown = await POST(request({ action: "delete", key: KEY }));
  const broken = await POST(
    new Request("http://localhost/api/media/multipart", {
      method: "POST",
      body: "não é json",
    }),
  );

  expect(unknown.status).toBe(400);
  expect(broken.status).toBe(400);
  // Nomes herdados do protótipo de um objeto não podem virar ação.
  for (const action of ["constructor", "toString", "__proto__"]) {
    expect((await POST(request({ action }))).status, action).toBe(400);
  }
  s3WasNotCalled();
});

test("complete e abort recusam chave de capa ou fora do formato com 400", async () => {
  const cover = "thumbnails/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b.webp";

  for (const pending of [
    complete({ key: cover }),
    complete({ key: "videos/../x.mp4" }),
    request({ action: "abort", key: cover, uploadId: "upload-1" }),
  ]) {
    expect((await POST(pending)).status).toBe(400);
  }
  s3WasNotCalled();
});

test("complete recusa uploadId ausente e lista de partes inválida com 400", async () => {
  for (const pending of [
    complete({ uploadId: "" }),
    complete({ parts: [] }),
    complete({ parts: "1,2" }),
    complete({ parts: [{ PartNumber: 0, ETag: '"a"' }] }),
    complete({ parts: [{ PartNumber: 1.5, ETag: '"a"' }] }),
    complete({ parts: [{ PartNumber: 10_001, ETag: '"a"' }] }),
    complete({ parts: [{ PartNumber: 1, ETag: "" }] }),
  ]) {
    expect((await POST(pending)).status).toBe(400);
  }
  s3WasNotCalled();
});

test("falha do S3 responde 500 sem expor o erro", async () => {
  createMultipart.mockRejectedValue(new Error("detalhe interno da AWS"));
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  const response = await POST(create());

  expect(response.status).toBe(500);
  expect(JSON.stringify(await response.json())).not.toContain(
    "detalhe interno",
  );
  consoleError.mockRestore();
});
