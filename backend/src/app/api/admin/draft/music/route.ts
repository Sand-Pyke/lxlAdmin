import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/server/auth';
import { draftMusicTracks } from '@/lib/draft-music';
import { assetRoot, uploadRoot } from '@/lib/storage-paths';

export const dynamic = 'force-dynamic';
const MAX_BYTES = 20 * 1024 * 1024;

function readMusicDirectory(dir: string) {
  return readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
}

export async function GET(request: NextRequest) {
  const { response } = await requireAdmin(request);
  if (response) return response;
  const [bundled, uploads] = await Promise.all([
    readMusicDirectory(path.join(assetRoot(), 'music')),
    readMusicDirectory(path.join(uploadRoot(), 'draft-music')),
  ]);
  return NextResponse.json(
    { ok: true, tracks: [...draftMusicTracks(bundled), ...draftMusicTracks(uploads, true)] },
    { headers: { 'Cache-Control': 'no-store, private' } },
  );
}

export async function POST(request: NextRequest) {
  const { response } = await requireAdmin(request);
  if (response) return response;
  const tooLarge = () =>
    NextResponse.json({ error: '单个音乐文件不能超过 20 MB' }, { status: 413 });
  if (Number(request.headers.get('content-length')) > MAX_BYTES + 64 * 1024) {
    return tooLarge();
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || !file.size) {
    return NextResponse.json({ error: '请选择非空的音乐文件' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) return tooLarge();

  const extension = path.extname(file.name).toLowerCase();
  const invalidAudio = () =>
    NextResponse.json({ error: '请上传有效的 MP3、WAV 或 OGG 音乐' }, { status: 400 });
  if (!['.mp3', '.wav', '.ogg'].includes(extension)) return invalidAudio();
  // Strip characters that are invalid in filenames across supported platforms.
  const title = file.name
    .slice(0, -extension.length)
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, '')
    .trim();
  if (!title || Buffer.byteLength(title) > 200) {
    return NextResponse.json({ error: '请使用较短的歌曲文件名' }, { status: 400 });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const isAudio =
    (extension === '.mp3' &&
      (bytes.toString('ascii', 0, 3) === 'ID3' ||
        (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))) ||
    (extension === '.wav' &&
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WAVE') ||
    (extension === '.ogg' && bytes.toString('ascii', 0, 4) === 'OggS');
  if (!isAudio) return invalidAudio();

  const dir = path.join(uploadRoot(), 'draft-music');
  const id = randomUUID().replaceAll('-', '');
  const name = `${id}_${title}${extension}`;
  const temporary = path.join(dir, `.${id}.tmp`);
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, path.join(dir, name));
  } finally {
    await rm(temporary, { force: true });
  }
  return NextResponse.json({ ok: true }, { status: 201 });
}
