import assert from 'node:assert/strict';
import {
  getTodayQuote,
  hasFundEstimate,
  hasMarketOpened,
  isMarketOpen,
  shouldAutoRefresh,
  shouldShowTradingSessionData,
  trimValuationSeriesAtClose
} from './fundValuation.mjs';

assert.equal(hasFundEstimate({ gsz: null, gszzl: null }), false);
assert.equal(hasFundEstimate({ gsz: '', gszzl: '' }), false);
assert.equal(hasFundEstimate({ gsz: '3.1847', gszzl: null }), true);
assert.equal(hasFundEstimate({ gsz: null, gszzl: 0 }), true);
assert.equal(
  shouldShowTradingSessionData({
    dataDate: '2026-09-08',
    todayStr: '2026-09-09',
    isTradingDay: true,
    currentMinutes: 9 * 60 + 30
  }),
  false
);
assert.equal(
  shouldShowTradingSessionData({
    dataDate: '2026-09-08',
    todayStr: '2026-09-09',
    isTradingDay: true,
    currentMinutes: 9 * 60 + 29
  }),
  true
);
assert.equal(
  shouldShowTradingSessionData({
    dataDate: '2026-09-08',
    todayStr: '2026-09-09',
    isTradingDay: false,
    currentMinutes: 10 * 60
  }),
  true
);
for (const [currentMinutes, expected] of [
  [9 * 60 + 30, false],
  [11 * 60 + 30, false],
  [11 * 60 + 31, true],
  [12 * 60 + 59, true],
  [13 * 60, false],
  [15 * 60, false],
  [15 * 60 + 1, true]
]) {
  assert.equal(
    shouldShowTradingSessionData({
      dataDate: '2026-09-08',
      todayStr: '2026-09-09',
      isTradingDay: true,
      currentMinutes
    }),
    expected,
    `昨日净值不应在开盘时冒充今日数据：${currentMinutes}`
  );
}
assert.equal(
  shouldShowTradingSessionData({
    dataDate: '2026-09-09 09:30',
    todayStr: '2026-09-09',
    isTradingDay: true,
    currentMinutes: 10 * 60
  }),
  true
);
assert.deepEqual(
  trimValuationSeriesAtClose([
    { time: '14:59', value: 1 },
    { time: '15:00', value: 2 },
    { time: '15:01', value: 3 }
  ]),
  [
    { time: '14:59', value: 1 },
    { time: '15:00', value: 2 }
  ]
);
assert.deepEqual(trimValuationSeriesAtClose(null), []);
assert.equal(isMarketOpen({ isTradingDay: true, currentMinutes: 11 * 60 + 30 }), true);
assert.equal(isMarketOpen({ isTradingDay: true, currentMinutes: 11 * 60 + 31 }), false);
assert.equal(isMarketOpen({ isTradingDay: true, currentMinutes: 15 * 60 }), true);
assert.equal(isMarketOpen({ isTradingDay: true, currentMinutes: 15 * 60 + 1 }), false);
assert.equal(
  shouldAutoRefresh({ isTradingDay: false, currentMinutes: 10 * 60, refreshOutsideTradingHours: false }),
  false
);
assert.equal(
  shouldAutoRefresh({ isTradingDay: false, currentMinutes: 10 * 60, refreshOutsideTradingHours: true }),
  true
);

for (const [isTradingDay, currentMinutes, expected] of [
  [true, 9 * 60 + 29, false],
  [true, 9 * 60 + 30, true],
  [true, 12 * 60, true],
  [true, 20 * 60, true],
  [false, 10 * 60, false]
]) {
  assert.equal(hasMarketOpened({ isTradingDay, currentMinutes }), expected, `${isTradingDay} ${currentMinutes}`);
}

const today = '2026-09-09';
const estimated = {
  dwjz: '2',
  jzrq: '2026-09-08',
  lastNav: '1.9',
  zzl: 5.26,
  gsz: 2.02,
  gszzl: 1,
  gztime: `${today} 09:24`
};
const published = { ...estimated, dwjz: '1.05', jzrq: today, lastNav: '1' };
assert.equal(getTodayQuote(estimated, ''), null, '没开盘时，集合竞价的估值也不算');
assert.equal(getTodayQuote(published, ''), null, '休市日补发的净值不算');
assert.deepEqual(getTodayQuote(estimated, today), { nav: 2.02, prevNav: 2 });
assert.deepEqual(getTodayQuote(published, today), { nav: 1.05, prevNav: 1 }, '净值公布后不再用估值');
assert.equal(getTodayQuote({ ...published, lastNav: null, zzl: 5 }, today).prevNav.toFixed(4), '1.0000');
assert.equal(getTodayQuote({ ...estimated, noValuation: true }, today), null);
assert.equal(getTodayQuote({ ...estimated, gztime: '2026-09-08 15:00' }, today), null, '昨天的估值不算');

console.log('fund valuation checks passed');
