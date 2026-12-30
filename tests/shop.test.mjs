import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  shopFormValues,
  shopPayload,
  validateShopImage,
  MAX_IMAGE_BYTES,
} from '../src/api/shop.ts';
import { rechargeBody } from '../src/api/recharge.ts';
import { CAREER_BACKGROUNDS } from '../src/api/career-backgrounds.ts';
import { NAMEPLATE_STYLES } from '../src/data/nameplates.ts';
import { TITLE_ICONS } from '../src/api/title-icons.ts';

test('title background accepts hex colors, preserves untouched colors and supports resetting', () => {
  const item = {
    ...shopFormValues(), category: 'TITLE', name: '季赛选手', price: 100,
    effectJson: '{"type":"title","value":"季赛选手","background":"#18304a"}',
  };
  const form = shopFormValues(item);
  assert.equal(form.titleBackground, '#18304a');
  assert.equal(Object.hasOwn(shopPayload({ ...form, price: 120 }, item), 'titleBackground'), false);
  assert.equal(shopPayload({ ...form, titleBackground: '#ABC' }, item).titleBackground, '#aabbcc');
  assert.equal(shopPayload({ ...form, titleBackground: '' }, item).titleBackground, '');
  assert.throws(() => shopPayload({ ...form, titleBackground: 'url(a)' }, item), /色值/);
});

test('title icons round-trip selections and uploads without rewriting legacy icons on a price edit', () => {
  const item = {
    ...shopFormValues(),
    category: 'TITLE',
    name: '赛季预言家',
    price: 100,
    icon: '🏅',
    effectJson: '{"type":"title","value":"赛季预言家"}',
  };
  const legacy = shopFormValues(item);
  assert.equal(Object.hasOwn(shopPayload(legacy, item), 'icon'), false);
  for (const preset of TITLE_ICONS) {
    assert.equal(shopPayload({ ...legacy, titleIcon: preset.value }, item).icon, preset.value);
    assert.equal(shopFormValues({ ...item, icon: preset.value }).titleIcon, preset.value);
  }
  const upload = '/assets/shop-icons/u1_2.svg';
  assert.equal(shopFormValues({ ...item, icon: upload }).titleIcon, 'custom');
  assert.equal(shopPayload({ ...legacy, titleIcon: 'custom', icon: upload }, item).icon, upload);
  assert.equal(shopPayload(legacy, { ...item, icon: upload }).icon, '');
  assert.throws(() => shopPayload({ ...legacy, titleIcon: 'custom', icon: '//example.org/icon.svg' }, item), /上传/);
});

test('career backgrounds have separate presets and can be repriced without changing their SVG', () => {
  for (const preset of CAREER_BACKGROUNDS) {
    assert.equal(NAMEPLATE_STYLES.some((plate) => plate.value === preset.value), false);
    for (const value of [preset.value, preset.image]) {
      const item = {
        ...shopFormValues(),
        category: 'CAREER_BACKGROUND',
        name: preset.label,
        price: 150,
        icon: preset.image,
        enabled: false,
        effectJson: JSON.stringify({ type: 'career_background', value }),
      };
      const form = shopFormValues(item);
      assert.equal(form.effectValue, preset.value);
      const update = shopPayload({ ...form, price: 120 }, item);
      assert.equal(update.price, 120);
      assert.equal(update.enabled, false);
      assert.equal(Object.hasOwn(update, 'effectValue'), false);
      assert.equal(Object.hasOwn(update, 'icon'), false);
      assert.equal(shopPayload(form).category, 'CAREER_BACKGROUND');
    }
  }
});

test('editing a functional card preserves its category and backend-only effect fields', () => {
  const card = {
    id: 3,
    category: 'ITEM_CARD',
    name: '免 ban 卡',
    price: 300,
    stock: 0,
    enabled: false,
    durationDays: null,
    icon: '',
    effectType: 'HERO_PROTECTION_CARD',
    effectJson: '{}',
    code: 'hero-card',
    groupCode: 'original-group',
    eligibleMinUserId: null,
    eligibleMaxUserId: null,
  };
  const form = shopFormValues(card);
  const body = shopPayload({ ...form, category: 'TITLE', name: '改名道具', price: 400 }, card);
  assert.equal(body.stock, 0);
  assert.equal(body.enabled, false);
  assert.equal(body.price, 400);
  for (const key of ['category', 'code', 'effectType', 'effectJson', 'groupCode', 'effectValue'])
    assert.equal(Object.hasOwn(body, key), false);
});

test('shop validates free claims, custom images and nullable duration/stock', () => {
  const values = {
    ...shopFormValues(),
    category: 'NAMEPLATE',
    name: '限定铭牌',
    price: 0,
    effectValue: 'custom',
    icon: '/assets/shop-icons/upload.png',
  };
  assert.throws(() => shopPayload(values), /免费商品/);
  const body = shopPayload({ ...values, eligibleMaxUserId: 100 });
  assert.equal(body.eligibleMaxUserId, 100);
  assert.equal(body.durationDays, null);
  assert.equal(body.effectValue, 'custom');
  assert.equal(Object.hasOwn(body, 'stock'), false);
  assert.throws(
    () => shopPayload({ ...values, eligibleMinUserId: 101, eligibleMaxUserId: 100 }),
    /不能大于/,
  );
  assert.throws(() => shopPayload({ ...values, eligibleMaxUserId: 100, icon: '' }), /先上传/);
  assert.throws(() => shopPayload({ ...values, price: 1.5 }), /整数/);
  assert.throws(() => shopPayload({ ...values, price: 1, durationDays: 0 }), /有效期/);
});

test('legacy decorative effects survive editing and built-in presets need no upload', () => {
  const background = {
    category: 'BACKGROUND',
    name: '背景',
    price: 10,
    icon: '✨',
    effectJson: '{"type":"background","value":"/assets/shop-icons/old.webp"}',
    durationDays: null,
    stock: null,
    enabled: true,
    eligibleMinUserId: null,
    eligibleMaxUserId: null,
  };
  assert.equal(
    shopPayload(shopFormValues(background), background).icon,
    '/assets/shop-icons/old.webp',
  );
  assert.equal(
    shopPayload({ ...shopFormValues(), name: '经典金框', price: 10 }).avatarFrameStyle,
    'gold',
  );
  const dynamic = { ...background, effectJson: '{"type":"background","value":"fx:meteor"}' };
  assert.equal(shopPayload(shopFormValues(dynamic), dynamic).dynamicBg, 'meteor');
});

test('upload limits and recharge amounts reject invalid input before submitting', () => {
  validateShopImage({ name: 'icon.svg', size: MAX_IMAGE_BYTES });
  assert.throws(() => validateShopImage({ name: 'file.exe', size: 10 }), /仅支持/);
  assert.throws(() => validateShopImage({ name: 'big.png', size: MAX_IMAGE_BYTES + 1 }), /5MB/);
  assert.deepEqual(rechargeBody(8, 200, ' 活动奖励 '), {
    userId: 8,
    amount: 200,
    note: '活动奖励',
  });
  for (const amount of [0, -1, 1.5, null, 2_147_483_648])
    assert.throws(() => rechargeBody(8, amount), /正整数/);
  assert.throws(() => rechargeBody(undefined, 100), /选择充值用户/);
});

test('font products round-trip a catalog key without accepting arbitrary font values', () => {
  const item = {
    ...shopFormValues(),
    category: 'FONT',
    name: '思源宋体',
    price: 100,
    effectJson: '{"type":"font","value":"noto-serif-sc"}',
  };
  const form = shopFormValues(item);
  assert.equal(form.effectValue, 'noto-serif-sc');
  assert.equal(shopPayload(form).category, 'FONT');
  const updated = shopPayload({ ...form, effectValue: 'ma-shan-zheng' }, item);
  assert.equal(updated.effectValue, 'ma-shan-zheng');
  assert.equal(Object.hasOwn(updated, 'category'), false);
  assert.throws(
    () => shopPayload({ ...form, effectValue: 'url(https://example.com/font)' }),
    /请选择字体/,
  );
});

test('自定义卡片图片支持新建、改价、换图和切回内置样式', () => {
  const icon = '/assets/shop-icons/s1_123.png';
  const form = { ...shopFormValues(), name: '照片', category: 'CARD_BACKGROUND', price: 100, effectValue: 'custom', icon };
  assert.equal(shopPayload(form).effectValue, icon);
  for (const invalid of ['', 'https://invalid.test/photo.jpg', '/assets/shop-icons/../s1_2.jpg'])
    assert.throws(() => shopPayload({ ...form, icon: invalid }), /上传卡片背景/);
  const item = { ...form, effectJson: JSON.stringify({ type: 'card_background', value: icon }) };
  const values = shopFormValues(item);
  assert.equal(values.effectValue, 'custom');
  assert.equal(shopPayload({ ...values, price: 200 }, item).effectValue, undefined);
  const next = '/assets/shop-icons/s1_234.webp';
  assert.equal(shopPayload({ ...values, icon: next }, item).effectValue, next);
  assert.equal(shopPayload({ ...values, effectValue: 'wave' }, item).effectValue, 'wave');
});

test('内置卡片背景允许改价和库存，不覆盖佩戴效果或创建空样式', () => {
  for (const value of ['summit', 'aurora']) {
    const item = {
      ...shopFormValues(), category: 'CARD_BACKGROUND', name: '金顶破晓', price: 150,
      effectJson: JSON.stringify({ type: 'card_background', value }),
    };
    const form = shopFormValues(item);
    const update = shopPayload({ ...form, price: 180, stock: 5, enabled: false }, item);
    assert.equal(update.price, 180);
    assert.equal(update.stock, 5);
    assert.equal(update.enabled, false);
    for (const key of ['category', 'icon', 'effectValue', 'effectJson', 'effectType', 'groupCode'])
      assert.equal(Object.hasOwn(update, key), false);
    assert.equal(shopPayload(form).effectValue, value);
    for (const effectValue of ['', 'unknown']) {
      assert.throws(() => shopPayload({ ...form, effectValue }), /请选择卡片背景样式/);
    }
  }
});
