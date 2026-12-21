import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { readMusicUpload } from '@/server/music-upload';
import { requireAdmin } from '@/server/auth';
import { draftMusicTracks } from '@/lib/draft-music';
import { assetRoot, uploadRoot } from '@/lib/storage-paths';

export const dynamic = 'force-dynamic';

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
  const music = await readMusicUpload(request);
  if (music instanceof NextResponse) return music;
  const { title, extension, bytes } = music;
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
