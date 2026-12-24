import assert from 'node:assert/strict';
import { TREND_STATE } from './backtestEngine.mjs';
import {
  cleanBacktestParams,
  describeSignal,
  describeTrend,
  isTrendRule,
  matchRule,
  resolveBacktestParams,
  ruleName,
  RULES,
  trendTarget
} from './backtestSignal.mjs';

let passed = 0;
const check = (name, test) => {
  test();
  passed++;
  console.log(`PASS ${name}`);
};
const [, hold, swing] = RULES;

check('没选过规则或只有旧版自动存下的参数时，用跟趋势', () => {
  assert.equal(matchRule(resolveBacktestParams(null)), 'trend');
  const legacy = { trigger: 'ma', direction: 'revert', n: 10, sell: 5, buy: 5, core: 70, batch: 0.2, buyback: 'lower' };
  assert.equal(matchRule(resolveBacktestParams(legacy)), 'trend');
});

check('用户选过或改过的参数保持不变', () => {
  assert.equal(matchRule(resolveBacktestParams({ ...swing.params, picked: true })), 'swing');
  assert.equal(matchRule(resolveBacktestParams(hold.params)), 'hold');
  const custom = resolveBacktestParams({ ...swing.params, sell: 8 });
  assert.equal(matchRule(custom), 'custom');
  assert.deepEqual(
    [hold, swing, { params: custom }].map((rule) => ruleName({ ...custom, ...rule.params })),
    ['一直持有', '涨卖跌买', '自己调的规则']
  );
  assert.equal(custom.sell, 8);
});

const params = cleanBacktestParams(resolveBacktestParams(null));
const signal = (state, extra = {}) => ({
  date: '2026-12-24',
  price: 2,
  state,
  changedToday: false,
  since: '2026-10-26',
  deviation: state === TREND_STATE.up ? 6 : -9,
  shortDeviation: -12,
  upAt: 2.3,
  downAt: 1.8,
  dipAt: 1.7,
  reboundAt: 2.2,
  ...extra
});
const { up, down, dip } = TREND_STATE;

check('走弱：满仓时卖一半，减过就说已到位，差一点不提示', () => {
  assert.equal(isTrendRule(params), true);
  assert.equal(trendTarget(signal(down), params), 0.5);
  const sell = describeTrend(signal(down), params, { share: 100, full: 100 });
  assert.deepEqual(
    [sell.tone, sell.label, sell.value, sell.part, sell.ratio],
    ['sell', '卖出', 100, 0.5, '持仓的 50%']
  );
  assert.equal(sell.reason, '10-26 跌破 200 日线，现在低 9.0%');
  assert.deepEqual(
    sell.next.map((item) => [item.then, Math.round(item.gap)]),
    [
      ['买回', 15],
      ['先买回', -15]
    ]
  );
  const done = describeTrend(signal(down), params, { share: 55, full: 100 });
  assert.deepEqual([done.tone, done.label], ['calm', '已减到位']);
});

check('转强：减过的买回到原来的份额，本来就满仓则不动', () => {
  const buy = describeTrend(signal(up), params, { share: 50, full: 100 });
  assert.deepEqual([buy.tone, buy.label, buy.value], ['buy', '买入', 100]);
  const keep = describeTrend(signal(up), params, { share: 100, full: 100 });
  assert.deepEqual([keep.tone, keep.label, keep.next[0].then], ['calm', '拿着不动', '减一半']);
});

check('急跌：没减的先别减，减过的先买回', () => {
  const wait = describeTrend(signal(dip), params, { share: 100, full: 100 });
  assert.deepEqual([wait.tone, wait.label], ['calm', '先别减']);
  assert.match(wait.reason, /等反弹再减$/);
  const buy = describeTrend(signal(dip), params, { share: 50, full: 100 });
  assert.deepEqual([buy.tone, buy.label], ['buy', '买入']);
  assert.match(buy.reason, /先买回等反弹$/);
});

check('没持有时只说趋势，不给买卖', () => {
  [up, down, dip].forEach((state) => {
    const view = describeTrend(signal(state), params);
    assert.deepEqual([view.tone, view.value, view.bar], ['calm', 0, null]);
  });
});

check('其他规则：只列真能买卖的线，零碎交易不算建议', () => {
  const base = {
    direction: 'revert',
    trigger: 'ma',
    metric: -1,
    price: 2,
    upper: 2.1,
    lower: 1.9,
    trades: [],
    state: { stopped: false, sleeveShare: 0.3, cashShare: 0 }
  };
  const rule = cleanBacktestParams(resolveBacktestParams({ ...swing.params, picked: true }));
  assert.deepEqual(
    describeSignal(base, rule, 1000).next.map((item) => item.then),
    ['卖出']
  );
  assert.equal(describeSignal({ ...base, trades: [{ type: 'buy', share: 0.0001 }] }, rule, 1000).tone, 'calm');
  const sell = describeSignal({ ...base, metric: 6, trades: [{ type: 'sell', share: 0.06 }] }, rule, 1000);
  assert.deepEqual([sell.label, sell.value, sell.part, sell.reason], ['卖出', 60, 0.06, '比 10 日线高 6.0%']);
  assert.equal(describeSignal(base, { ...rule, core: 100 }, 1000).label, '一直持有');
});

console.log(`建议检查：${passed} 项通过`);
