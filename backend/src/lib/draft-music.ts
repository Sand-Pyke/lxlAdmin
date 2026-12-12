const uploadedMusicName = /^[a-f0-9]{32}_([^<>:"/\\|?*\p{Cc}]+)\.(mp3|wav|ogg)$/iu;

export function isUploadedDraftMusic(name: string) {
  return uploadedMusicName.test(name);
}

export function draftMusicTracks(files: { name: string; isFile(): boolean }[], uploaded = false) {
  return files
    .filter(
      (file) =>
        file.isFile() && (uploaded ? isUploadedDraftMusic(file.name) : /\.mp3$/i.test(file.name)),
    )
    .map(({ name }) => ({
      name: uploaded ? name.match(uploadedMusicName)![1] : name.replace(/\.mp3$/i, ''),
      src: `${uploaded ? '/api/admin/draft/music' : '/assets/music'}/${encodeURIComponent(name)}`,
      uploaded,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
}
