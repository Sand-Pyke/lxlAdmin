export const SHOP_FONTS = [
  { value: 'noto-serif-sc', label: '思源宋体', family: '"Noto Serif SC Variable", serif' },
  { value: 'ma-shan-zheng', label: '马善政楷书', family: '"Ma Shan Zheng", serif' },
  {
    value: 'zcool-qingke-huangyou',
    label: '站酷庆科黄油体',
    family: '"ZCOOL QingKe HuangYou", sans-serif',
  },
  { value: 'zcool-kuaile', label: '站酷快乐体', family: '"ZCOOL KuaiLe", sans-serif' },
  { value: 'long-cang', label: '龙藏体', family: '"Long Cang", cursive' },
  { value: 'font-aurora', label: '极光幻彩', family: '"ZCOOL QingKe HuangYou", sans-serif' },
  { value: 'font-magma', label: '熔岩裂变', family: '"Long Cang", cursive' },
  { value: 'font-prism', label: '棱镜脉冲', family: '"ZCOOL KuaiLe", sans-serif' },
  { value: 'font-cyan', label: '电光青', family: '"Noto Serif SC Variable", serif' },
];

export function findShopFont(value: unknown) {
  return SHOP_FONTS.find((font) => font.value === value);
}
