import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCoreAdmin } from '@/server/auth';
import { coreAdminRoute, notFound, requiredId } from '@/server/api';
import { readMusicUpload } from '@/server/music-upload';
import { deleteStoredObject, putStoredObject } from '@/server/uploads';

export const dynamic = 'force-dynamic';

export const GET = coreAdminRoute(async () => {
  try {
    return { tracks: await prisma.homeMusic.findMany({ orderBy: { id: 'asc' } }) };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021') {
      return { tracks: [], pendingMigration: true };
    }
    throw error;
  }
});

export async function POST(request: NextRequest) {
  const { response } = await requireCoreAdmin(request);
  if (response) return response;
  const music = await readMusicUpload(request);
  if (music instanceof NextResponse) return music;
  const { title, extension, bytes } = music;
  const filename = randomUUID().replaceAll('-', '') + extension;
  const type =
    extension === '.mp3' ? 'audio/mpeg' : extension === '.wav' ? 'audio/wav' : 'audio/ogg';
  await putStoredObject('home-music', filename, bytes, type);
  try {
    const track = await prisma.homeMusic.create({ data: { title, filename } });
    return NextResponse.json({ ok: true, track }, { status: 201 });
  } catch (error) {
    await deleteStoredObject('home-music', filename);
    throw error;
  }
}

export const DELETE = coreAdminRoute(async ({ query }) => {
  const id = requiredId(query.get('id'));
  const track = await prisma.homeMusic.findUnique({ where: { id } });
  if (!track) throw notFound('歌曲已删除');
  await prisma.homeMusic.deleteMany({ where: { id } });
  if (!track.bundled) await deleteStoredObject('home-music', track.filename);
});
