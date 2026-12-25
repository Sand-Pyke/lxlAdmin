import path from 'node:path';
import { NextResponse } from 'next/server';
import { assetRoot, safeAssetPath } from '@/lib/storage-paths';
import { serveLocalAsset } from '@/server/local-asset';
import { serveUploadedImage, serveVideo } from '@/server/uploads';

export const dynamic = 'force-dynamic';
const types: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.json': 'application/json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};
export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await context.params;
  const root = assetRoot();
  const file = safeAssetPath(root, segments);
  const type = file && types[path.extname(file).toLowerCase()];
  if (!file || !type) return new NextResponse('Not Found', { status: 404 });
  const local = await serveLocalAsset(root, file, type, request.headers.get('range'));
  if (local) return local;
  if (segments.length === 2) {
    const [kind, name] = segments;
    if (kind === 'videos') return serveVideo(name, request.headers.get('range'));
    if (
      kind === 'forum' ||
      kind === 'avatars' ||
      kind === 'user-bg' ||
      kind === 'shop-icons' ||
      kind === 'team-logos'
    ) {
      return serveUploadedImage(kind, name, new URL(request.url).searchParams.get('w'));
    }
  }
  return new NextResponse('Not Found', { status: 404 });
}
