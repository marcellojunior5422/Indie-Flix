import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

type S3Module = typeof import("./s3");

const MiB = 1024 * 1024;
const GB = 1024 * MiB;
const VIDEO_KEY = "videos/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b.mp4";
const COVER_KEY = "thumbnails/3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b.webp";

const ENV = {
  AWS_S3_BUCKET: "bucket-teste",
  AWS_REGION: "us-east-1",
  AWS_ACCESS_KEY_ID: "AKIATESTE",
  AWS_SECRET_ACCESS_KEY: "segredo-de-teste",
};

function stubEnv(values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) {
    vi.stubEnv(name, value);
  }
}

// As URLs são assinadas de verdade (localmente, sem rede); só o envio de comandos é simulado.
const send = vi.spyOn(S3Client.prototype, "send");
let s3: S3Module;

beforeAll(async () => {
  stubEnv(ENV);
  vi.resetModules();
  s3 = await import("./s3");
});

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  send.mockReset();
});

function sentCommands() {
  return send.mock.calls.map(([command]) => command);
}

test("edge sem variáveis do S3 falha nomeando as quatro", async () => {
  stubEnv({
    AWS_S3_BUCKET: "",
    AWS_REGION: "",
    AWS_ACCESS_KEY_ID: "",
    AWS_SECRET_ACCESS_KEY: "",
  });
  vi.resetModules();

  try {
    const error = await import("./s3").then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(Error);
    for (const name of Object.keys(ENV)) {
      expect((error as Error).message).toContain(name);
    }
  } finally {
    stubEnv(ENV);
  }
});

describe("presignPut", () => {
  test("assina PUT da capa no bucket, com content-type assinado e validade de 600 s", async () => {
    const url = new URL(await s3.presignPut(COVER_KEY, "image/webp"));

    expect(url.hostname).toContain("bucket-teste");
    expect(url.pathname).toBe(`/${COVER_KEY}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("600");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain(
      "content-type",
    );
    expect(send).not.toHaveBeenCalled();
  });
});

describe("createMultipart", () => {
  test("abre o upload em partes com a chave e o content-type", async () => {
    send.mockResolvedValueOnce({ UploadId: "upload-1" } as never);

    const { uploadId } = await s3.createMultipart(
      VIDEO_KEY,
      "video/mp4",
      10 * MiB,
    );

    expect(uploadId).toBe("upload-1");
    const [command] = sentCommands();
    expect(command).toBeInstanceOf(CreateMultipartUploadCommand);
    expect(command.input).toMatchObject({
      Bucket: "bucket-teste",
      Key: VIDEO_KEY,
      ContentType: "video/mp4",
    });
  });

  test("gera uma URL por parte de 64 MiB, numeradas a partir de 1", async () => {
    send.mockResolvedValueOnce({ UploadId: "upload-1" } as never);

    const { urls } = await s3.createMultipart(
      VIDEO_KEY,
      "video/mp4",
      2 * 64 * MiB + 1,
    );

    expect(urls).toHaveLength(3);
    urls.forEach((raw, index) => {
      const url = new URL(raw);
      expect(url.pathname).toBe(`/${VIDEO_KEY}`);
      expect(url.searchParams.get("partNumber")).toBe(String(index + 1));
      expect(url.searchParams.get("uploadId")).toBe("upload-1");
    });
  });

  test("arquivo de exatamente 64 MiB gera uma URL só", async () => {
    send.mockResolvedValueOnce({ UploadId: "upload-1" } as never);

    const { urls } = await s3.createMultipart(VIDEO_KEY, "video/mp4", 64 * MiB);

    expect(urls).toHaveLength(1);
  });

  test("edge URLs das partes assinadas com validade de 21600 s", async () => {
    send.mockResolvedValueOnce({ UploadId: "upload-1" } as never);

    const { urls } = await s3.createMultipart(
      VIDEO_KEY,
      "video/mp4",
      3 * 64 * MiB,
    );

    for (const raw of urls) {
      expect(new URL(raw).searchParams.get("X-Amz-Expires")).toBe("21600");
    }
  });
});

describe("completeMultipart", () => {
  test("envia as partes ordenadas por PartNumber", async () => {
    send
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({ ContentLength: 3 * MiB } as never);

    await s3.completeMultipart(VIDEO_KEY, "upload-1", [
      { PartNumber: 3, ETag: '"c"' },
      { PartNumber: 1, ETag: '"a"' },
      { PartNumber: 2, ETag: '"b"' },
    ]);

    const [complete] = sentCommands();
    expect(complete).toBeInstanceOf(CompleteMultipartUploadCommand);
    expect(complete.input).toMatchObject({
      Bucket: "bucket-teste",
      Key: VIDEO_KEY,
      UploadId: "upload-1",
      MultipartUpload: {
        Parts: [
          { PartNumber: 1, ETag: '"a"' },
          { PartNumber: 2, ETag: '"b"' },
          { PartNumber: 3, ETag: '"c"' },
        ],
      },
    });
  });

  test("confere o objeto final com HeadObject e devolve o tamanho", async () => {
    send
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({ ContentLength: 10 * GB } as never);

    const result = await s3.completeMultipart(VIDEO_KEY, "upload-1", [
      { PartNumber: 1, ETag: '"a"' },
    ]);

    expect(result).toEqual({ size: 10 * GB });
    const commands = sentCommands();
    expect(commands[1]).toBeInstanceOf(HeadObjectCommand);
    expect(commands[1].input).toMatchObject({ Key: VIDEO_KEY });
    expect(commands).toHaveLength(2);
  });

  test("objeto final acima de 10 GB é apagado e lança ObjectTooLargeError", async () => {
    send
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({ ContentLength: 10 * GB + 1 } as never)
      .mockResolvedValueOnce({} as never);

    await expect(
      s3.completeMultipart(VIDEO_KEY, "upload-1", [
        { PartNumber: 1, ETag: '"a"' },
      ]),
    ).rejects.toBeInstanceOf(s3.ObjectTooLargeError);

    const deletion = sentCommands()[2];
    expect(deletion).toBeInstanceOf(DeleteObjectCommand);
    expect(deletion.input).toMatchObject({
      Bucket: "bucket-teste",
      Key: VIDEO_KEY,
    });
  });
});

describe("abortMultipart e deleteObject", () => {
  test("abortMultipart envia AbortMultipartUpload com chave e uploadId", async () => {
    send.mockResolvedValueOnce({} as never);

    await s3.abortMultipart(VIDEO_KEY, "upload-1");

    const [command] = sentCommands();
    expect(command).toBeInstanceOf(AbortMultipartUploadCommand);
    expect(command.input).toMatchObject({
      Bucket: "bucket-teste",
      Key: VIDEO_KEY,
      UploadId: "upload-1",
    });
  });

  test("deleteObject envia DeleteObject da chave", async () => {
    send.mockResolvedValueOnce({} as never);

    await s3.deleteObject(COVER_KEY);

    const [command] = sentCommands();
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: "bucket-teste",
      Key: COVER_KEY,
    });
  });

  test("chave fora do formato é recusada sem falar com o S3", async () => {
    await expect(s3.deleteObject("videos/../segredo.mp4")).rejects.toThrow();
    await expect(s3.presignGet("outra-pasta/arquivo.mp4")).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("leitura", () => {
  test("presignGet assina GET com validade de 3600 s", async () => {
    const url = new URL(await s3.presignGet(VIDEO_KEY));

    expect(url.pathname).toBe(`/${VIDEO_KEY}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(url.searchParams.has("x-id")).toBe(true);
    expect(url.searchParams.get("x-id")).toBe("GetObject");
  });

  test("getObjectBytes devolve os bytes do corpo do objeto", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    send.mockResolvedValueOnce({
      Body: { transformToByteArray: async () => bytes },
    } as never);

    await expect(s3.getObjectBytes(COVER_KEY)).resolves.toEqual(bytes);

    const [command] = sentCommands();
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: "bucket-teste",
      Key: COVER_KEY,
    });
  });
});
