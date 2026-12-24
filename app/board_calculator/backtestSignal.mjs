import lodash from 'lodash';
import { toAdjustedSeries } from './analytics.mjs';
import { DEFAULTS, prepare, TREND_STATE } from './backtestEngine.mjs';
import { parseRedemptionTiers } from './decision.mjs';

const { isObject } = lodash;

export const TRIGGERS = [
  ['ma', '偏离均线'],
  ['last', '相对上次成交价'],
  ['day', '当日涨跌幅']
];
export const TRIGGER_NAME = Object.fromEntries(TRIGGERS);

/** 可以直接选的规则，第一条是默认。依据写在 BacktestLab 的「为什么默认跟趋势」 */
export const RULES = [
  {
    id: 'trend',
    name: '跟趋势',
    hint: '跌破 200 日均线 3% 减一半，涨回上方 3% 再买；跌得异常急时先买回',
    params: {
      trigger: 'ma',
      direction: 'trend',
      n: 200,
      sell: 3,
      buy: 3,
      core: 50,
      batch: 1,
      panic: 2.5,
      trend: false,
      stop: 0
    }
  },
  { id: 'hold', name: '一直持有', hint: '不择时，也不给买卖建议', params: { core: 100, stop: 0 } },
  {
    id: 'swing',
    name: '涨卖跌买',
    hint: '比 10 日均线高 5% 卖一点，低 5% 买一点',
    params: {
      trigger: 'ma',
      direction: 'revert',
      n: 10,
      sell: 5,
      buy: 5,
      core: 70,
      batch: 0.2,
      buyback: 'lower',
      panic: 0,
      trend: false,
      stop: 0
    }
  }
];
/** 这组参数是哪条现成规则；都对不上就是自己调的 */
export const matchRule = (params) =>
  RULES.find((rule) => Object.entries(rule.params).every(([key, value]) => params[key] === value))?.id || 'custom';
export const ruleName = (params) => RULES.find((rule) => rule.id === matchRule(params))?.name || '自己调的规则';

export const backtestStorageKey = (fundId) => `board-backtest:${fundId}`;

/** 本基金选的规则参数；没选过时用默认的跟趋势 */
export function resolveBacktestParams(saved) {
  const base = { ...DEFAULTS, cashYield: 1.5 };
  // 旧版一打开回测就会自动存下涨卖跌买，没有 picked 又一个参数都没改的，不算用户自己选的
  const chosen = isObject(saved) && (saved.picked || matchRule({ ...base, ...saved }) !== 'swing');
  return { ...base, ...(chosen ? saved : RULES[0].params) };
}

export const cleanBacktestParams = (params) => ({
  ...params,
  trigger: ['ma', 'last', 'day'].includes(params.trigger) ? params.trigger : 'ma',
  direction: params.direction === 'trend' ? 'trend' : 'revert',
  n: Math.max(2, Math.round(Number(params.n) || DEFAULTS.n)),
  sell: Math.max(0.1, Number(params.sell) || 0.1),
  buy: Math.max(0, Number(params.buy) || 0),
  core: Math.min(100, Math.max(0, Number(params.core) || 0)),
  interval: 0, // 基金每天都能交易，不限制两次交易的间隔（旧版保存的间隔一律忽略）
  stop: Math.min(90, Math.max(0, Number(params.stop) || 0)),
  panic: Math.max(0, Number(params.panic) || 0),
  cashYield: Math.max(0, Number(params.cashYield) || 0),
  trendLookback: Math.max(1, Math.round(Number(params.trendLookback) || 20)),
  timeoutDays: Math.max(1, Math.round(Number(params.timeoutDays) || 60))
});

/** 净值历史 + 赎回费规则 + 申购费率 → 回测引擎输入；历史不足 30 天返回 null */
export function prepareBacktestData(history, redeemRows, fundRate) {
  const series = toAdjustedSeries(history);
  if (series.length < 30) return null;
  const tiers = parseRedemptionTiers(redeemRows);
  return prepare({
    dates: series.map((row) => row.date),
    nav: series.map((row) => row.nav),
    tiers: tiers
      ? tiers.map((tier) => [tier.minDays, Number.isFinite(tier.maxDays) ? tier.maxDays : null, tier.rate])
      : [[0, null, 0]],
    buyFee: Number(fundRate) / 100 || 0
  });
}

/** 跟趋势看的是状态：每天都能说出该拿几成。其他规则（含分批、止损）只在碰线那天给出一笔买卖 */
export const isTrendRule = (params) =>
  params.trigger === 'ma' && params.direction === 'trend' && params.batch >= 1 && params.core < 100 && !params.stop;
export const trendTarget = (signal, params) => (signal.state === TREND_STATE.down ? params.core / 100 : 1);

/** 几成仓：1 → 满仓，0.5 → 5 成 */
export const tenthsText = (value) => {
  const tenths = Math.round(value * 10);
  return tenths >= 10 ? '满仓' : tenths <= 0 ? '空仓' : `${tenths} 成`;
};

const change = (signal, price, then) => ({ price, gap: (price / signal.price - 1) * 100, then });

/**
 * 跟趋势的建议：现在的份额和这个状态该拿的份额差多少，就建议卖多少或买多少。
 * 差不到 1 成就算到位，不提示零碎的买卖；没持有时只说趋势。
 */
export function describeTrend(signal, params, { share = 0, full = 0 } = {}) {
  const target = trendTarget(signal, params);
  const now = full > 0 ? share / full : 0;
  const line = `${params.n} 日线`;
  const cut = params.core === 50 ? '减一半' : `减到${tenthsText(params.core / 100)}`;
  const gap = Math.abs(signal.deviation).toFixed(1);
  const side = `现在${signal.deviation < 0 ? '低' : '高'} ${gap}%`;
  const since = signal.since?.slice(0, 4) === signal.date.slice(0, 4) ? signal.since.slice(5) : signal.since;
  const { up, down, dip } = TREND_STATE;
  const freshTurn = signal.since === signal.date;
  const short = share > 0 && target - now >= 0.1;

  const view = { tone: 'calm', value: 0, ratio: '', bar: share > 0 ? { now, target } : null, next: [] };
  if (signal.state === up) {
    view.label = share > 0 ? '拿着不动' : '趋势向上';
    view.reason = !since ? `一直在 ${line}上方，${side}` : `${freshTurn ? '今天' : since} 站上 ${line}，${side}`;
    view.next = [change(signal, signal.downAt, cut)];
  } else if (signal.state === down) {
    view.label = share > 0 ? '已减到位' : '趋势走弱';
    view.reason =
      signal.changedToday && !freshTurn
        ? `急跌后弹回 10 日线，还没站上 ${line}`
        : !since
          ? `一直在 ${line}下方，${side}`
          : `${freshTurn ? '今天' : since} 跌破 ${line}，${side}`;
    view.next = [
      change(signal, signal.upAt, '买回'),
      ...(signal.dipAt > 0 ? [change(signal, signal.dipAt, '先买回')] : [])
    ];
  } else if (signal.state === dip) {
    view.label = share > 0 ? '先别减' : '急跌中';
    view.reason = `跌得异常急，比 10 日线低 ${Math.abs(signal.shortDeviation).toFixed(1)}%${
      share > 0 ? (short ? '，先买回等反弹' : '，等反弹再减') : ''
    }`;
    view.next = [change(signal, signal.reboundAt, cut)];
  }
  if (share > 0 && signal.state === down && now - target >= 0.1) {
    view.label = '卖出';
    view.tone = 'sell';
    view.value = (share - target * full) * signal.price;
    view.part = 1 - target / now;
    view.ratio = `持仓的 ${Math.round(view.part * 100)}%`;
  } else if (short && signal.state !== down) {
    view.label = '买入';
    view.tone = 'buy';
    view.value = (full - share) * signal.price;
    view.ratio = '回到满仓';
  }
  return view;
}

/** 触发指标的说法：离均线 / 较上次成交价 / 今天涨跌 */
const triggerText = (signal, params) => {
  const size = `${Math.abs(signal.metric).toFixed(1)}%`;
  if (signal.trigger === 'day') return `今天${signal.metric < 0 ? '跌' : '涨'} ${size}`;
  const base = signal.trigger === 'last' ? `基准价 ${Number(signal.base).toFixed(4)} ` : ` ${params.n} 日线`;
  return `比${base}${signal.metric < 0 ? '低' : '高'} ${size}`;
};

const TRADE_LABEL = { sell: '卖出', buy: '买入', stop: '止损清仓', reenter: '重新买入' };

/** 其他规则的建议：今天碰线就给一笔买卖，到了线却不交易时说明为什么 */
export function describeSignal(signal, params, positionValue) {
  const follow = signal.direction === 'trend';
  const canSell = signal.state.sleeveShare >= 0.001;
  const canBuy = signal.state.cashShare >= 0.001;
  const metric = triggerText(signal, params);
  const view = {
    tone: 'calm',
    label: '不操作',
    value: 0,
    ratio: '',
    reason: metric,
    bar: null,
    // 只列还没碰到、碰到了也确实能买卖的线
    next: [
      ...(signal.upper > signal.price && (follow ? canBuy : canSell)
        ? [change(signal, signal.upper, follow ? '买入' : '卖出')]
        : []),
      ...(signal.lower < signal.price && (follow ? canSell : canBuy)
        ? [change(signal, signal.lower, follow ? '卖出' : '买回')]
        : [])
    ]
  };
  // 满仓后现金利息会触发几分钱的买入，不到千分之一的不当成建议
  const trade = signal.trades[0]?.share >= 0.001 ? signal.trades[0] : null;
  if (params.core >= 100 && !params.stop) {
    return { ...view, label: '一直持有', reason: '不择时，不给买卖建议', next: [] };
  }
  if (trade) {
    view.label = TRADE_LABEL[trade.type];
    view.tone = trade.type === 'sell' || trade.type === 'stop' ? 'sell' : 'buy';
    view.value = trade.share * positionValue;
    view.part = trade.share;
    view.ratio = `持仓的 ${(view.part * 100).toFixed(0)}%`;
    view.next = [];
    if (trade.type === 'stop') view.reason = `从高点回落超过 ${params.stop}%，全部卖出`;
    else if (trade.type === 'reenter') view.reason = `止损后重新站上 ${params.n} 日线`;
    else if (trade.type === 'buy' && !follow && signal.trigger === 'ma' && params.buyback === 'ma')
      view.reason = `回到 ${params.n} 日线附近`;
  } else if (signal.state.stopped) {
    view.reason = `止损后空仓，站上 ${params.n} 日线再买回`;
  } else if (signal.trendBlocks && signal.price >= signal.upper) {
    view.label = '先不卖';
    view.reason = `${metric}，但 ${params.n} 日线还在向上`;
  } else if (signal.price >= signal.upper || signal.price <= signal.lower) {
    const sold = follow ? signal.price <= signal.lower : signal.price >= signal.upper;
    if (sold && !canSell) view.reason = `${metric}，机动仓已卖完`;
    else if (!sold && !canBuy) view.reason = `${metric}，机动仓已满`;
  }
  return view;
}
