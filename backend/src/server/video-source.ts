import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { badRequest } from '@/server/api';
import { createOssClient, ossKey } from '@/server/uploads';

export type VideoSource = { key: string; multipartId: string };
const PRIVATE_SOURCE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'x-oss-object-acl': 'private',
};

function sourceClient() {
  const client = createOssClient();
  if (!client) throw new Error('OSS 视频存储尚未配置');
  return client;
}

const notFoundInOss = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  (('status' in error && error.status === 404) ||
    ('code' in error && error.code === 'NoSuchUpload'));

export async function createVideoSource(uploadId: string): Promise<VideoSource> {
  const key = ossKey('videos', `.incoming/${uploadId}`);
  const { uploadId: multipartId } = await sourceClient().initMultipartUpload(key, {
    headers: {
      'Content-Type': 'application/octet-stream',
      ...PRIVATE_SOURCE_HEADERS,
    },
  });
  return { key, multipartId };
}

export async function signVideoParts(source: VideoSource, sizes: number[]) {
  const signer = createOssClient(true);
  if (!signer) throw new Error('OSS 视频存储尚未配置');
  return Promise.all(
    sizes.map((size, index) =>
      signer.signatureUrlV4(
        'PUT',
        1800,
        {
          headers: { 'content-length': String(size) },
          queries: { uploadId: source.multipartId, partNumber: index + 1 },
        },
        source.key,
        ['content-length'],
      ),
    ),
  );
}

export async function inspectVideoSource(source: VideoSource, size: number, sizes: number[]) {
  const client = sourceClient();
  try {
    const { parts } = await client.listParts(source.key, source.multipartId);
    const listed = Array.isArray(parts) ? parts : [parts];
    const verified = listed.flatMap((part) => {
      const number = Number(part.PartNumber);
      return Number.isInteger(number) && sizes[number - 1] === Number(part.Size) && part.ETag
        ? [{ number, etag: part.ETag }]
        : [];
    });
    return { complete: false as const, parts: verified };
  } catch (error) {
    if (!notFoundInOss(error)) throw error;
    const object = await client.head(source.key);
    if (Number(object.res.headers['content-length']) !== size) {
      throw badRequest('OSS 原片大小不正确，请重新上传');
    }
    return { complete: true as const };
  }
}

export async function downloadVideoSource(
  source: VideoSource,
  size: number,
  sizes: number[],
  target: string,
) {
  const client = sourceClient();
  const state = await inspectVideoSource(source, size, sizes);
  if (!state.complete) {
    if (state.parts.length !== sizes.length) throw badRequest('视频分片未上传齐全');
    await client.completeMultipartUpload(source.key, source.multipartId, state.parts, {
      headers: PRIVATE_SOURCE_HEADERS,
    });
  }
  const { stream } = await client.getStream(source.key);
  await pipeline(stream, createWriteStream(target, { mode: 0o600 }));
  if ((await stat(target)).size !== size) throw badRequest('下载的原片大小不正确');
}

export async function discardVideoSource(source: VideoSource) {
  const client = sourceClient();
  try {
    await client.abortMultipartUpload(source.key, source.multipartId);
  } catch (error) {
    if (!notFoundInOss(error)) throw error;
  }
  await client.delete(source.key);
}
