import { Storage } from "@google-cloud/storage";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { safeDownload } from "@/utils/security/safeDownload";
import { extractCloudObjectKeyFromUrl } from "@/utils/storage/cloudObjectStorage";
import { log } from "@/utils/misc/logger";

type VoiceSampleOwner = {
  serverId: number;
  sampleId: number;
};

type VoiceSampleStoreOptions = VoiceSampleOwner & { buffer: Buffer };

type VoiceSampleStorageConfig =
  | { backend: "gcs"; bucket: string; prefix: string; publicBaseUrl: string }
  | { backend: "s3"; bucket: string; prefix: string; publicBaseUrl: string; region: string; endpoint?: string };

const LOCAL_VOICE_SAMPLE_BASE_DIR = path.resolve(process.cwd(), "data", "voice-samples");
const LOCAL_VOICE_SAMPLE_ROOT_PREFIX = "data/voice-samples/";
const SPEECH_SAMPLE_MAX_MB = Math.max(1, Number.parseInt(process.env.SPEECH_SAMPLE_MAX_MB ?? "10", 10) || 10);
let cachedGcsStorage: Storage | null = null;
let cachedS3Client: S3Client | null = null;
let cachedS3Region: string | null = null;
let cachedS3Endpoint: string | undefined;

function getVoiceSampleStorageConfig(): VoiceSampleStorageConfig | null {
  if (process.env.RUN_ENV !== "production") {
    return null;
  }

  const gcsBucket = process.env.VOICE_SAMPLE_GCS_BUCKET?.trim();
  if (gcsBucket) {
    const prefix = (process.env.VOICE_SAMPLE_GCS_PREFIX || "voice-samples").replace(/^\/+/, "").replace(/\/+$/, "");
    const publicBaseUrl =
      process.env.VOICE_SAMPLE_PUBLIC_BASE_URL?.trim() || `https://storage.googleapis.com/${gcsBucket}`;
    return { backend: "gcs", bucket: gcsBucket, prefix, publicBaseUrl };
  }

  const s3Bucket = process.env.VOICE_SAMPLE_S3_BUCKET?.trim();
  if (!s3Bucket) {
    log.warn(
      "[Voice Sample Storage] Neither VOICE_SAMPLE_GCS_BUCKET nor VOICE_SAMPLE_S3_BUCKET is set; falling back to local storage.",
    );
    return null;
  }

  const region =
    process.env.VOICE_SAMPLE_S3_REGION?.trim() ||
    process.env.AVATAR_S3_REGION?.trim() ||
    process.env.AWS_REGION?.trim() ||
    "us-east-1";
  const endpoint = process.env.S3_ENDPOINT?.trim() || undefined;
  const prefix = (process.env.VOICE_SAMPLE_S3_PREFIX || "voice-samples").replace(/^\/+/, "").replace(/\/+$/, "");
  const publicBaseUrl =
    process.env.VOICE_SAMPLE_PUBLIC_BASE_URL?.trim() || `https://${s3Bucket}.s3.${region}.amazonaws.com`;

  return { backend: "s3", bucket: s3Bucket, prefix, publicBaseUrl, region, endpoint };
}

function getGcsStorage(): Storage {
  if (!cachedGcsStorage) {
    cachedGcsStorage = new Storage();
  }
  return cachedGcsStorage;
}

function getS3Client(region: string, endpoint?: string): S3Client {
  if (!cachedS3Client || cachedS3Region !== region || cachedS3Endpoint !== endpoint) {
    cachedS3Region = region;
    cachedS3Endpoint = endpoint;
    cachedS3Client = new S3Client({
      region,
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    });
  }
  return cachedS3Client;
}

function buildVoiceSampleObjectKey(config: VoiceSampleStorageConfig, options: VoiceSampleOwner): string {
  return `${config.prefix}/servers/${options.serverId}/samples/${options.sampleId}.wav`;
}

function buildPublicUrl(config: VoiceSampleStorageConfig, key: string): string {
  const baseUrl = config.publicBaseUrl.replace(/\/+$/, "");
  return `${baseUrl}/${key}`;
}

function buildLocalStoredPath(options: VoiceSampleOwner): string {
  return path.posix.join("data", "voice-samples", String(options.serverId), `${options.sampleId}.wav`);
}

function normalizeStoredPath(storedPath: string): string {
  return storedPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function resolveLocalVoiceSamplePath(reference: string): string | null {
  const normalizedPath = normalizeStoredPath(reference);
  const pathFromCwd = normalizedPath.startsWith(LOCAL_VOICE_SAMPLE_ROOT_PREFIX)
    ? normalizedPath
    : path.posix.join(LOCAL_VOICE_SAMPLE_ROOT_PREFIX, normalizedPath);
  const resolvedPath = path.resolve(process.cwd(), pathFromCwd);
  const relativePath = path.relative(LOCAL_VOICE_SAMPLE_BASE_DIR, resolvedPath);

  if (relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))) {
    return resolvedPath;
  }

  log.warn(`[Voice Sample Storage] Rejected path outside data/voice-samples: ${reference}`);
  return null;
}

function extractKeyFromVoiceSampleUrl(config: VoiceSampleStorageConfig, url: string): string | null {
  return extractCloudObjectKeyFromUrl(config, url);
}

async function storeVoiceSampleLocally(options: VoiceSampleStoreOptions): Promise<string | null> {
  const storedPath = buildLocalStoredPath(options);
  const absolutePath = resolveLocalVoiceSamplePath(storedPath);
  if (!absolutePath) {
    return null;
  }

  try {
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, options.buffer);
    log.success(`[Voice Sample Storage] Stored voice sample at ${storedPath}`);
    return normalizeStoredPath(storedPath);
  } catch (error) {
    log.warn(`[Voice Sample Storage] Failed to store voice sample locally`, error);
    return null;
  }
}

export async function storeVoiceSample(options: VoiceSampleStoreOptions): Promise<string | null> {
  const config = getVoiceSampleStorageConfig();
  if (!config) return storeVoiceSampleLocally(options);

  const key = buildVoiceSampleObjectKey(config, options);

  if (config.backend === "gcs") {
    try {
      await getGcsStorage()
        .bucket(config.bucket)
        .file(key)
        .save(options.buffer, {
          contentType: "audio/wav",
          metadata: { cacheControl: "public, max-age=31536000, immutable" },
        });
      const publicUrl = buildPublicUrl(config, key);
      log.success(`[Voice Sample Storage] Uploaded voice sample to GCS (${publicUrl})`);
      return publicUrl;
    } catch (error) {
      await log.error("[Voice Sample Storage] Failed to upload voice sample to GCS", error, {
        errorType: "GcsUploadError",
        metadata: { bucket: config.bucket, key },
      });
      return null;
    }
  }

  try {
    await getS3Client(config.region, config.endpoint).send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: options.buffer,
        ContentType: "audio/wav",
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );
    const publicUrl = buildPublicUrl(config, key);
    log.success(`[Voice Sample Storage] Uploaded voice sample to S3 (${publicUrl})`);
    return publicUrl;
  } catch (error) {
    await log.error("[Voice Sample Storage] Failed to upload voice sample to S3", error, {
      errorType: "S3UploadError",
      metadata: { bucket: config.bucket, key },
    });
    return null;
  }
}

export async function loadStoredVoiceSampleBuffer(reference: string, signal?: AbortSignal): Promise<Buffer | null> {
  signal?.throwIfAborted();
  const trimmedReference = reference.trim();
  if (!trimmedReference) {
    return null;
  }

  if (/^https?:\/\//i.test(trimmedReference)) {
    const downloadResult = await safeDownload(trimmedReference, {
      maxSizeMB: SPEECH_SAMPLE_MAX_MB,
      timeoutMs: 30_000,
      externalSignal: signal,
    });

    if (!downloadResult.success || !downloadResult.buffer) {
      return null;
    }

    return downloadResult.buffer;
  }

  const absolutePath = resolveLocalVoiceSamplePath(trimmedReference);
  if (!absolutePath) {
    return null;
  }

  try {
    const stat = await fs.stat(absolutePath);
    if (stat.size > SPEECH_SAMPLE_MAX_MB * 1024 * 1024) return null;
    return await fs.readFile(absolutePath, { signal });
  } catch (error) {
    log.warn(`[Voice Sample Storage] Failed to load local voice sample ${trimmedReference}`, error);
    return null;
  }
}

function zonosReferenceDirectory(reference: string) {
  if (/^https?:\/\//i.test(reference)) {
    const config = getVoiceSampleStorageConfig();
    const key = config && extractKeyFromVoiceSampleUrl(config, reference);
    if (!config || !key) throw new Error("Unknown reference storage location");
    return { config, directory: `${key}.zonos/` };
  }
  const local = resolveLocalVoiceSamplePath(reference);
  if (!local || local === LOCAL_VOICE_SAMPLE_BASE_DIR) throw new Error("Invalid local reference storage location");
  return { config: null, directory: `${local}.zonos/` };
}

export async function readZonosReference(reference: string, scope: string): Promise<Buffer | null> {
  const { config, directory } = zonosReferenceDirectory(reference);
  const key = `${directory}${scope}.json`;
  const maxBytes = 64 * 1024;
  try {
    if (config?.backend === "gcs") {
      const [data] = await getGcsStorage().bucket(config.bucket).file(key).download({ start: 0, end: maxBytes });
      return data;
    }
    if (config?.backend === "s3") {
      const object = await getS3Client(config.region, config.endpoint).send(
        new GetObjectCommand({ Bucket: config.bucket, Key: key, Range: `bytes=0-${maxBytes}` }),
      );
      if (!object.Body) throw new Error("Empty Zonos reference object");
      return Buffer.from(await object.Body.transformToByteArray());
    }
    return Buffer.from(
      await Bun.file(key)
        .slice(0, maxBytes + 1)
        .arrayBuffer(),
    );
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === "NoSuchKey" || ("code" in error && (error.code === 404 || error.code === "ENOENT")))
    )
      return null;
    throw error;
  }
}

export async function writeZonosReference(reference: string, scope: string, data: Buffer): Promise<void> {
  const { config, directory } = zonosReferenceDirectory(reference);
  const key = `${directory}${scope}.json`;
  if (config?.backend === "gcs") {
    await getGcsStorage()
      .bucket(config.bucket)
      .file(key)
      .save(data, { contentType: "application/json", metadata: { cacheControl: "private, no-store" } });
  } else if (config?.backend === "s3") {
    await getS3Client(config.region, config.endpoint).send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: data,
        ContentType: "application/json",
        CacheControl: "private, no-store",
      }),
    );
  } else {
    await fs.mkdir(directory, { recursive: true });
    const pending = `${key}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(pending, data, { mode: 0o600 });
      await fs.rename(pending, key);
    } finally {
      await fs.rm(pending, { force: true });
    }
  }
}

async function deleteZonosReferences(reference: string): Promise<void> {
  const { config, directory } = zonosReferenceDirectory(reference);
  if (!config) {
    await fs.rm(directory, { recursive: true, force: true });
  } else if (config.backend === "gcs") {
    await getGcsStorage().bucket(config.bucket).deleteFiles({ prefix: directory, force: true });
  } else {
    const client = getS3Client(config.region, config.endpoint);
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({ Bucket: config.bucket, Prefix: directory, ContinuationToken: token }),
      );
      const results = await Promise.allSettled(
        (page.Contents ?? []).map((object) =>
          client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: object.Key })),
        ),
      );
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      token = page.NextContinuationToken;
    } while (token);
  }
}

export function isVoiceSampleOwnedBy(reference: string, owner: VoiceSampleOwner): boolean {
  const target = reference.trim();
  if (/^https?:\/\//i.test(target)) {
    const config = getVoiceSampleStorageConfig();
    return config !== null && extractKeyFromVoiceSampleUrl(config, target) === buildVoiceSampleObjectKey(config, owner);
  }
  return resolveLocalVoiceSamplePath(target) === resolveLocalVoiceSamplePath(buildLocalStoredPath(owner));
}

export async function deleteStoredVoiceSample(reference: string, hasZonosReferences = false): Promise<boolean> {
  const target = reference.trim();
  if (!target) {
    return false;
  }

  if (/^https?:\/\//i.test(target)) {
    const config = getVoiceSampleStorageConfig();
    if (!config) {
      return false;
    }

    const key = extractKeyFromVoiceSampleUrl(config, target);
    if (!key) {
      return false;
    }

    const backend = config.backend === "gcs" ? "GCS" : "S3";
    try {
      const results = await Promise.allSettled([
        config.backend === "gcs"
          ? getGcsStorage().bucket(config.bucket).file(key).delete()
          : getS3Client(config.region, config.endpoint).send(
              new DeleteObjectCommand({ Bucket: config.bucket, Key: key }),
            ),
        hasZonosReferences ? deleteZonosReferences(target) : undefined,
      ]);
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      log.info(`[Voice Sample Storage] Deleted voice sample object ${key} from ${backend}`);
      return true;
    } catch (error) {
      await log.error(`[Voice Sample Storage] Failed to clean up voice sample ${key} from ${backend}`, error, {
        errorType: config.backend === "gcs" ? "GcsDeleteError" : "S3DeleteError",
        metadata: { bucket: config.bucket, key },
      });
      return false;
    }
  }

  const absolutePath = resolveLocalVoiceSamplePath(target);
  if (!absolutePath) {
    return false;
  }

  try {
    const [wav, codes] = await Promise.allSettled([fs.unlink(absolutePath), deleteZonosReferences(target)]);
    if (codes.status === "rejected") throw codes.reason;
    if (wav.status === "rejected") throw wav.reason;
    log.info(`[Voice Sample Storage] Deleted local voice sample ${normalizeStoredPath(target)}`);
    return true;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return false;
    }

    log.warn(`[Voice Sample Storage] Failed to delete local voice sample ${target}`, error);
    return false;
  }
}
