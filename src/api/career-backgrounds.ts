export const CAREER_BACKGROUNDS = [
  { value: 'solar-crown', label: '日冕王冠' },
  { value: 'aurora-orbit', label: '极光星轨' },
  { value: 'crimson-moon', label: '赤月锋芒' },
  { value: 'neon-terminal', label: '霓虹终端' },
  { value: 'jade-dragon', label: '翡翠龙印' },
  { value: 'storm-breaker', label: '雷霆风暴' },
  { value: 'ember-phoenix', label: '烬羽凤凰' },
  { value: 'violet-gate', label: '紫晶星门' },
  { value: 'abyss-tide', label: '潮汐深蓝' },
  { value: 'silver-wings', label: '银翼勋章' },
].map((style) => ({ ...style, image: `/assets/career-backgrounds/${style.value}.svg` }));

export function findCareerBackground(value: unknown) {
  return CAREER_BACKGROUNDS.find((style) => style.value === value || style.image === value);
}
