import { describe, expect, test } from "vitest";
import { buildKey, isValidKey, PART_SIZE, validateUpload } from "./storage";

const MB = 1024 * 1024;
const GB = 1024 * MB;
const UUID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";

describe("validateUpload", () => {
  test("aceita capa jpeg, png e webp de até 5 MB e vídeo mp4 de até 10 GB", () => {
    for (const contentType of ["image/jpeg", "image/png", "image/webp"]) {
      expect(
        validateUpload({ type: "thumbnails", contentType, size: 5 * MB }),
      ).toEqual({ ok: true, type: "thumbnails", contentType, size: 5 * MB });
    }
    expect(
      validateUpload({
        type: "videos",
        contentType: "video/mp4",
        size: 10 * GB,
      }),
    ).toEqual({
      ok: true,
      type: "videos",
      contentType: "video/mp4",
      size: 10 * GB,
    });
  });

  // STOR-04
  test("recusa com 413 capa acima de 5 MB e vídeo acima de 10 GB", () => {
    expect(
      validateUpload({
        type: "thumbnails",
        contentType: "image/png",
        size: 5 * MB + 1,
      }),
    ).toMatchObject({ ok: false, status: 413 });
    expect(
      validateUpload({
        type: "videos",
        contentType: "video/mp4",
        size: 10 * GB + 1,
      }),
    ).toMatchObject({ ok: false, status: 413 });
  });

  // STOR-05
  test("recusa com 415 tipo fora da lista de cada mídia", () => {
    expect(
      validateUpload({
        type: "thumbnails",
        contentType: "image/gif",
        size: MB,
      }),
    ).toMatchObject({ ok: false, status: 415 });
    expect(
      validateUpload({
        type: "thumbnails",
        contentType: "video/mp4",
        size: MB,
      }),
    ).toMatchObject({ ok: false, status: 415 });
    expect(
      validateUpload({ type: "videos", contentType: "video/webm", size: MB }),
    ).toMatchObject({ ok: false, status: 415 });
    expect(
      validateUpload({ type: "videos", contentType: "image/png", size: MB }),
    ).toMatchObject({ ok: false, status: 415 });
  });

  // STOR-06
  test("recusa com 400 tamanho 0, negativo, ausente ou tipo de mídia desconhecido", () => {
    for (const size of [0, -1, 1.5, undefined, "10", Number.NaN]) {
      expect(
        validateUpload({ type: "videos", contentType: "video/mp4", size }),
        String(size),
      ).toMatchObject({ ok: false, status: 400 });
    }
    expect(
      validateUpload({ type: "audios", contentType: "video/mp4", size: MB }),
    ).toMatchObject({ ok: false, status: 400 });
  });
});

// PLAY-05
describe("isValidKey", () => {
  test("aceita videos/<uuid>.mp4 e thumbnails/<uuid>.(jpg|png|webp)", () => {
    expect(isValidKey(`videos/${UUID}.mp4`)).toBe(true);
    expect(isValidKey(`thumbnails/${UUID}.jpg`)).toBe(true);
    expect(isValidKey(`thumbnails/${UUID}.png`)).toBe(true);
    expect(isValidKey(`thumbnails/${UUID}.webp`)).toBe(true);
  });

  test("recusa extensão trocada, pasta desconhecida, travessia e lixo", () => {
    for (const key of [
      `videos/${UUID}.jpg`,
      `thumbnails/${UUID}.mp4`,
      `audios/${UUID}.mp4`,
      `videos/../${UUID}.mp4`,
      `videos/${UUID}.mp4/../../etc/passwd`,
      `videos/nao-e-uuid.mp4`,
      `/videos/${UUID}.mp4`,
      "",
    ]) {
      expect(isValidKey(key), key).toBe(false);
    }
  });
});

describe("buildKey", () => {
  test("gera chave válida com a extensão do tipo informado", () => {
    const video = buildKey("videos", "video/mp4");
    const cover = buildKey("thumbnails", "image/webp");

    expect(video).toMatch(/^videos\/[0-9a-f-]{36}\.mp4$/);
    expect(cover).toMatch(/^thumbnails\/[0-9a-f-]{36}\.webp$/);
    expect(isValidKey(video)).toBe(true);
    expect(isValidKey(cover)).toBe(true);
    expect(buildKey("videos", "video/mp4")).not.toBe(video);
  });
});

test("parte de 64 MiB: 10 GB cabem no máximo de 10.000 partes do S3", () => {
  expect(PART_SIZE).toBe(64 * MB);
  // O S3 exige parte mínima de 5 MiB (exceto a última) e no máximo 10.000 partes.
  expect(PART_SIZE).toBeGreaterThanOrEqual(5 * MB);
  expect(Math.ceil((10 * GB) / PART_SIZE)).toBeLessThanOrEqual(10_000);
});
