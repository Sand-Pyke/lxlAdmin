export const TITLE_ICONS = [
  ['astral-seal', '星辉印章'],
  ['tidal-compass', '潮汐罗盘'],
  ['orchid-prism', '紫晶棱镜'],
  ['ember-wing', '烬羽'],
  ['jade-knot', '翡翠结'],
  ['thunder-crest', '雷纹盾'],
].map(([key, label]) => ({ value: `/assets/title-effects/${key}.svg`, label }));

export const DEFAULT_TITLE_ICON = TITLE_ICONS[0].value;

export function isUploadedTitleIcon(icon: string) {
  return /^\/assets\/shop-icons\/[\w-]+\.(?:svg|png|webp|gif|jpe?g)$/i.test(icon);
}

export function titleIconMode(icon: string) {
  if (TITLE_ICONS.some((preset) => preset.value === icon)) return icon;
  return isUploadedTitleIcon(icon) ? 'custom' : '';
}
