import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isValidKey, MAX_SIZES, PART_SIZE } from "./storage";

const REQUIRED_ENV = [
  "AWS_S3_BUCKET",
  "AWS_REGION",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
] as const;

if (REQUIRED_ENV.some((name) => !process.env[name])) {
  throw new Error(`Configure as variáveis do S3: ${REQUIRED_ENV.join(", ")}.`);
}

const BUCKET = process.env.AWS_S3_BUCKET as string;

// Região e credenciais (AWS_*) o SDK lê sozinho do ambiente.
const client = new S3Client({});

// Capa é enviada logo após o pedido; 10 min sobram e limitam o reuso da URL.
const PUT_EXPIRES = 600;
// Um vídeo de 10 GB numa conexão lenta pode levar horas (spec: 6 h).
const PART_EXPIRES = 6 * 60 * 60;
// Spec PLAY-01: leitura assinada por 1 h.
const GET_EXPIRES = 60 * 60;

export class ObjectTooLargeError extends Error {
  constructor() {
    super("O arquivo ultrapassa o limite permitido.");
    this.name = "ObjectTooLargeError";
  }
}

function assertKey(key: string) {
  if (!isValidKey(key)) {
    throw new Error(`Chave de mídia inválida: ${key}`);
  }
}

export async function presignPut(
  key: string,
  contentType: string,
): Promise<string> {
  assertKey(key);
  return getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      ContentType: contentType,
    }),
    // Assinar o content-type impede enviar outro tipo de arquivo na mesma URL.
    { expiresIn: PUT_EXPIRES, signableHeaders: new Set(["content-type"]) },
  );
}

export async function createMultipart(
  key: string,
  contentType: string,
  size: number,
): Promise<{ uploadId: string; urls: string[] }> {
  assertKey(key);
  const { UploadId } = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: BUCKET,
      Key: key,
      ContentType: contentType,
    }),
  );

  if (!UploadId) {
    throw new Error("O S3 não devolveu o UploadId.");
  }

  const partCount = Math.ceil(size / PART_SIZE);
  const urls = await Promise.all(
    Array.from({ length: partCount }, (_, index) =>
      getSignedUrl(
        client,
        new UploadPartCommand({
          Bucket: BUCKET,
          Key: key,
          UploadId,
          PartNumber: index + 1,
        }),
        { expiresIn: PART_EXPIRES },
      ),
    ),
  );

  return { uploadId: UploadId, urls };
}

export async function completeMultipart(
  key: string,
  uploadId: string,
  parts: { PartNumber: number; ETag: string }[],
): Promise<{ size: number }> {
  assertKey(key);
  await client.send(
    new CompleteMultipartUploadCommand({
      Bucket: BUCKET,
      Key: key,
      UploadId: uploadId,
      // O S3 recusa partes fora de ordem; as respostas chegam em paralelo.
      MultipartUpload: {
        Parts: [...parts].sort((a, b) => a.PartNumber - b.PartNumber),
      },
    }),
  );

  // O tamanho declarado veio do navegador; o que vale é o objeto que ficou no S3.
  const { ContentLength = 0 } = await client.send(
    new HeadObjectCommand({ Bucket: BUCKET, Key: key }),
  );

  if (ContentLength > MAX_SIZES.videos) {
    await deleteObject(key);
    throw new ObjectTooLargeError();
  }

  return { size: ContentLength };
}

export async function abortMultipart(
  key: string,
  uploadId: string,
): Promise<void> {
  assertKey(key);
  await client.send(
    new AbortMultipartUploadCommand({
      Bucket: BUCKET,
      Key: key,
      UploadId: uploadId,
    }),
  );
}

export async function deleteObject(key: string): Promise<void> {
  assertKey(key);
  await client.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}

export async function presignGet(key: string): Promise<string> {
  assertKey(key);
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: BUCKET, Key: key }),
    { expiresIn: GET_EXPIRES },
  );
}

export async function getObjectBytes(key: string): Promise<Uint8Array> {
  assertKey(key);
  const { Body } = await client.send(
    new GetObjectCommand({ Bucket: BUCKET, Key: key }),
  );

  if (!Body) {
    throw new Error(`Objeto sem conteúdo: ${key}`);
  }

  return Body.transformToByteArray();
}
