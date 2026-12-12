import { ApiError, request } from './client.ts';
const DRAFT_MUSIC_PATH = '/api/admin/draft/music';
export const draftMusicQueryKey = ['draft-music'] as const;
export const draftMusicChannelName = 'lxl-draft-music';

export type DraftMusicTrack = { name: string; src: string; uploaded?: boolean };

export const LEGACY_MUSIC_TRACKS: DraftMusicTrack[] = [
  { name: 'Prelude to Battle', src: '/assets/music/Prelude%20to%20Battle.mp3' },
  { name: 'Way Too Long', src: '/assets/music/Way%20Too%20Long.mp3' },
];
export async function loadDraftMusic(signal?: AbortSignal) {
  try {
    return await request<{ tracks: DraftMusicTrack[] }>(DRAFT_MUSIC_PATH, {
      signal,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { tracks: LEGACY_MUSIC_TRACKS };
    throw error;
  }
}

export function uploadDraftMusic(file: File) {
  const body = new FormData();
  body.set('file', file);
  return request<{ ok: true }>(DRAFT_MUSIC_PATH, { method: 'POST', body, timeoutMs: 120_000 });
}

export function deleteDraftMusic(src: string) {
  return request<{ ok: true }>(src, { method: 'DELETE' });
}
