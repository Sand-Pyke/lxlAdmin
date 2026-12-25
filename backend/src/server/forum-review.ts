// Both services run this server-only module against the same ForumRule table.
// Keep the user and management copies identical when changing matching behavior.
import { Converter } from 'opencc-js';
import { SensitiveWordTool } from 'sensitive-word-tool';

export const categories = ['人身攻击', '辱骂', '涉政', '色情低俗', '赌博诈骗', '广告引流', '其他'];
export const actions = ['BLOCK', 'MASK', 'ALLOW'];
type Rule = { phrase: string; normalized: string; category: string; action: string };
type Hit = { phrase: string; category: string; action: string; start: number; end: number };
let simplify: ReturnType<typeof Converter> | undefined;

// Retain original UTF-16 offsets so inserting punctuation or emoji cannot shift a mask.
function fold(text: string) {
  simplify ??= Converter({ from: 'tw', to: 'cn' });
  const offsets: { start: number; end: number }[] = [];
  let value = '',
    i = 0;
  for (const char of text) {
    const unit = (char === '么' ? '么' : simplify(char.normalize('NFKC')))
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
    value += unit;
    for (let j = 0; j < unit.length; j++) offsets.push({ start: i, end: i + char.length });
    i += char.length;
  }
  return { value, offsets };
}
export const normalizePhrase = (phrase: string) => fold(phrase).value;

const adPatterns: [string, RegExp][] = [
  [
    '推广联系方式',
    /(?:加我?|联系|私聊|咨询|详询|搜索|扫码|进|加入)(?:微信|微星|威信|薇信|vx|v信|wechat|weixin|qq号?|扣扣|群号?|q群|qq群|电报|飞机|v)[a-z0-9]{5,}/g,
  ],
  ['引流账号', /(?:微信号|加微|加薇|扣扣群|qq群号?|群号|vx号?|v信号|qq号)[a-z0-9]{5,}/g],
  ['推广手机号码', /(?:电话|手机|联系我?|加我?|致电|咨询热线|同微)1[3-9]\d{9}/g],
  [
    '推广链接或号码',
    /(?:代练|上分包赢|接单|卖号|出售|低价|刷单|返利|兼职|博彩|领福利|免费领取|优惠|优惠券|代理|赚钱|推广|私服|点击领取).{0,18}?(?:https?|www|1[3-9]\d{9}|(?:微信|vx|qq|加v|联系)[a-z0-9]{4,})/gu,
  ],
  ['推广链接', /(?:https?|www)[a-z0-9]{3,80}(?:代练|私服|秒到账|刷单|下注|返利|博彩|优惠券)/g],
  [
    '短链引流',
    /(?:加群|扫码|福利|兼职|推广|领钱|点击|进群|代练).{0,10}(?:tcn|bitly|tme|urlcn|qmqqcom)[a-z0-9]{4,}/gu,
  ],
];

export function createReview(rules: Rule[]) {
  const dictionary = new Map(rules.map((r) => [r.normalized, r]));
  const lengths = [...new Set([...dictionary.keys()].map((s) => s.length))];
  const tool = new SensitiveWordTool({
    wordList: [...dictionary.keys()],
    useDefaultWords: false,
    noiseWords: ' ',
  });
  return (text: string) => {
    const { value, offsets } = fold(text);
    const hits: Hit[] = [],
      exceptions: Hit[] = [];
    function add(rule: Omit<Rule, 'normalized'>, i: number, length: number) {
      const hit = {
        phrase: rule.phrase,
        category: rule.category,
        action: rule.action,
        start: offsets[i].start,
        end: offsets[i + length - 1].end,
      };
      (rule.action === 'ALLOW' ? exceptions : hits).push(hit);
    }
    // The library's match list may omit overlapping matches. Check every span on a hit.
    if (dictionary.size && tool.verify(value)) {
      for (let i = 0; i < value.length; i++)
        for (const length of lengths) {
          if (i + length > value.length) continue;
          const rule = dictionary.get(value.slice(i, i + length));
          if (rule) add(rule, i, length);
        }
    }
    for (const [phrase, pattern] of adPatterns) {
      for (const m of value.matchAll(pattern))
        add({ phrase, category: '广告引流', action: 'BLOCK' }, m.index!, m[0].length);
    }
    const active = hits.filter(
      (h) => !exceptions.some((x) => x.start <= h.start && h.end <= x.end),
    );
    const blocked = active.find((h) => h.action === 'BLOCK');
    const match = blocked ?? active[0];
    if (!match) return { action: 'PASS', text, category: '', rule: '' };
    if (blocked) return { action: 'BLOCK', text: '', category: match.category, rule: match.phrase };
    const chars = text.split('');
    for (const hit of active) chars.fill('*', hit.start, hit.end);
    return { action: 'MASK', text: chars.join(''), category: match.category, rule: match.phrase };
  };
}
