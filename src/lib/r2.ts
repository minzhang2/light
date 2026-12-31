import "server-only";

import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";

const imageFormats = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
} as const;

type ImageMimeType = keyof typeof imageFormats;
type R2Config = { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string };

function getR2Config() {
  const values = {
    accountId: process.env.R2_ACCOUNT_ID?.trim(),
    accessKeyId: process.env.R2_ACCESS_KEY_ID?.trim(),
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY?.trim(),
    bucket: process.env.R2_BUCKET_NAME?.trim(),
  };
  const present = Object.values(values).filter(Boolean).length;
  if (present === 0) return null;
  if (present !== Object.keys(values).length) {
    throw new Error("R2 requires R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME.");
  }
  return values as R2Config;
}

let client: S3Client | null = null;

function getR2Client(config: R2Config) {
  client ??= new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  return client;
}

export function isR2Configured() {
  return getR2Config() !== null;
}

export async function storeGeneratedImage(ownerId: string, content: string) {
  const config = getR2Config();
  if (!config) return content;

  const match = content.match(/^\[生成图片\]\ndata:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=]+)$/i);
  if (!match) return content;

  const mimeType = match[1] as ImageMimeType;
  const data = Buffer.from(match[2], "base64");
  const id = randomUUID();
  const key = `users/${ownerId}/images/${id}.${imageFormats[mimeType]}`;
  await getR2Client(config).send(new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    Body: data,
    ContentType: mimeType,
  }));
  return `[生成图片]\n/api/chat/images/${id}`;
}

export async function readGeneratedImage(ownerId: string, id: string) {
  const config = getR2Config();
  if (!config || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const client = getR2Client(config);

  for (const [mimeType, extension] of Object.entries(imageFormats)) {
    try {
      const response = await client.send(new GetObjectCommand({
        Bucket: config.bucket,
        Key: `users/${ownerId}/images/${id}.${extension}`,
      }));
      if (!response.Body) return null;
      return { body: response.Body.transformToWebStream(), mimeType };
    } catch (error) {
      if ((error as { name?: string }).name !== "NoSuchKey") throw error;
    }
  }
  return null;
}
