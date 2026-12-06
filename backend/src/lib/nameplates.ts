import { CAREER_BACKGROUNDS, findCareerBackground } from '@/lib/career-backgrounds';

/** 报名铭牌：内置设计与后台上传的横幅共用一套展示和校验。 */
export const NAMEPLATES = [
  { value: 'champion', label: '冠军之冠', image: '/assets/nameplates/champion.svg', price: 80 },
  { value: 'neon', label: '峡谷霓虹', image: '/assets/nameplates/neon.svg', price: 60 },
  { value: 'orbit', label: '星轨徽章', image: '/assets/nameplates/orbit.svg', price: 60 },
  { value: 'crimson', label: '赤焰王冠', image: '/assets/nameplates/crimson.svg', price: 1999 },
  { value: 'aurora', label: '极光冰晶', image: '/assets/nameplates/aurora.svg', price: 1999 },
  { value: 'jade', label: '翡翠长生', image: '/assets/nameplates/jade.svg', price: 1999 },
  { value: 'storm', label: '雷霆苍穹', image: '/assets/nameplates/storm.svg', price: 1999 },
  { value: 'phoenix', label: '烬凰归途', image: '/assets/nameplates/phoenix.svg', price: 1999 },
  { value: 'royal', label: '紫金王座', image: '/assets/nameplates/royal.svg', price: 1999 },
] as const;

/** 动态款供后台选用，不自动生成默认商品，售价与上架由管理员设置。 */
export const ANIMATED_NAMEPLATES = [
  {
    value: 'void-jump',
    label: '深空跃迁 · 动态',
    image: '/assets/nameplates/void-jump.svg',
    animated: true,
  },
  {
    value: 'crimson-eclipse',
    label: '赤月刃痕 · 动态',
    image: '/assets/nameplates/crimson-eclipse.svg',
    animated: true,
  },
  {
    value: 'holo-terminal',
    label: '全息终端 · 动态',
    image: '/assets/nameplates/holo-terminal.svg',
    animated: true,
  },
  {
    value: 'ink-leviathan',
    label: '墨海游鲲 · 动态',
    image: '/assets/nameplates/ink-leviathan.svg',
    animated: true,
  },
] as const;

export const NAMEPLATE_STYLES = [...NAMEPLATES, ...ANIMATED_NAMEPLATES, ...CAREER_BACKGROUNDS] as const;

export function isAnimatedNameplate(value: string) {
  return ANIMATED_NAMEPLATES.some((plate) => plate.value === value || plate.image === value);
}

export function nameplateImage(value: string) {
  const preset = NAMEPLATE_STYLES.find((item) => item.value === value);
  if (preset) return preset.image;
  if (/^\/assets\/(shop-icons|nameplates)\/[a-zA-Z0-9._/-]+$/.test(value) && !value.includes('..'))
    return value;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    /* Unknown values render as the default row. */
  }
  return '';
}

export function nameplateValue(effectJson: string) {
  try {
    const effect = JSON.parse(effectJson) as { type?: unknown; value?: unknown };
    if (typeof effect.value !== 'string') return '';
    if (effect.type === 'career_background') return findCareerBackground(effect.value)?.value ?? '';
    return effect.type === 'nameplate' && nameplateImage(effect.value) ? effect.value : '';
  } catch {
    return '';
  }
}
