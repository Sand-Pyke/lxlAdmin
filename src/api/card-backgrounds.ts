export function isCardImage(value: unknown): value is string {
  return typeof value === 'string' && /^\/assets\/shop-icons\/s\d+_\d+\.(?:png|jpe?g|webp|gif|svg)$/i.test(value);
}

export const CARD_BACKGROUNDS = [
  {
    value: "aurora",
    label: "极光航线",
    description: "极光越过针叶林，照亮雪原",
    animated: true,
    sky: "#06243c",
    haze: "#218c94",
    light: "#6dffdc",
  },
  {
    value: "orbit",
    label: "星环远征",
    description: "流星划过紫色星环和陨石带",
    animated: true,
    sky: "#170e42",
    haze: "#6746c5",
    light: "#ecc2ff",
  },
  {
    value: "sakura",
    label: "樱吹雪",
    description: "月下花枝，落英随风掠过山谷",
    animated: true,
    sky: "#341437",
    haze: "#ba547a",
    light: "#ffd0dd",
  },
  {
    value: "city",
    label: "霓虹零点",
    description: "雨丝穿过天际线，霓虹倒映在江面",
    animated: true,
    sky: "#101639",
    haze: "#4b48af",
    light: "#58edff",
  },
  {
    value: "abyss",
    label: "深海信标",
    description: "发光水母与气泡缓缓上浮",
    animated: true,
    sky: "#003762",
    haze: "#007da3",
    light: "#77edff",
  },
  {
    value: "summit",
    label: "金顶破晓",
    description: "晨光描出雪峰的金色棱线",
    animated: false,
    sky: "#36253b",
    haze: "#b96738",
    light: "#ffda88",
  },
  {
    value: "wave",
    label: "青岚怒涛",
    description: "群青海浪与银白色的浪花",
    animated: false,
    sky: "#0b2951",
    haze: "#297bb6",
    light: "#bcf4ff",
  },
  {
    value: "gate",
    label: "朱月神社",
    description: "朱红满月，山巅鸟居与归雁",
    animated: false,
    sky: "#320f24",
    haze: "#9d2930",
    light: "#ff8565",
  },
  {
    value: "dunes",
    label: "落日遗迹",
    description: "铜色沙丘间矗立着古老的金字塔",
    animated: false,
    sky: "#39183e",
    haze: "#cb5245",
    light: "#ffb366",
  },
  {
    value: "bamboo",
    label: "墨隐竹林",
    description: "青山叠翠，竹叶映着一轮清月",
    animated: false,
    sky: "#092c2c",
    haze: "#39826e",
    light: "#d2fbd1",
  },
] as const;

export function findCardBackground(value: unknown) {
  return CARD_BACKGROUNDS.find((style) => style.value === value);
}
