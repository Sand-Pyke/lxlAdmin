import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { isUploadedDraftMusic } from '@/lib/draft-music';
import { uploadRoot } from '@/lib/storage-paths';
import { requireAdmin } from '@/server/auth';
import { serveLocalAsset } from '@/server/local-asset';

export const dynamic = 'force-dynamic';
const audioTypes: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

export async function GET(request: NextRequest, context: { params: Promise<{ name: string }> }) {
  const { response } = await requireAdmin(request);
  if (response) return response;
  const { name } = await context.params;
  if (!isUploadedDraftMusic(name)) return new NextResponse('Not Found', { status: 404 });

  const root = path.join(uploadRoot(), 'draft-music');
  const audio = await serveLocalAsset(
    root,
    path.join(root, name),
    audioTypes[path.extname(name).toLowerCase()],
    request.headers.get('range'),
  );
  if (!audio) return new NextResponse('Not Found', { status: 404 });
  audio.headers.set('Cache-Control', 'private, no-store');
  return audio;
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ name: string }> }) {
  const { response } = await requireAdmin(request);
  if (response) return response;
  const { name } = await context.params;
  if (!isUploadedDraftMusic(name)) {
    return NextResponse.json({ error: '找不到可删除的上传歌曲' }, { status: 404 });
  }
  try {
    await unlink(path.join(uploadRoot(), 'draft-music', name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('删除大屏音乐失败', error);
      return NextResponse.json({ error: '音乐删除失败，请重试' }, { status: 500 });
    }
  }
  return NextResponse.json({ ok: true });
}
