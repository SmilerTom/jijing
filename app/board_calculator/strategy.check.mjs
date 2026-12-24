import assert from 'node:assert/strict';
import { calculateTrackedHolding, getStrategyQuote } from './strategy.mjs';

let passed = 0;
const check = (name, test) => {
  test();
  passed++;
  console.log(`PASS ${name}`);
};
const now = new Date(2026, 8, 10, 12);

check('当天正式净值尚未公布时，使用当日估值', () => {
  const quote = getStrategyQuote(
    { dwjz: 1, jzrq: '2026-09-09', gsz: 1.25, gszzl: 25, gztime: '2026-09-10 10:00' },
    [],
    { preferEstimate: true, now }
  );
  assert.equal(quote.nav, 1.25);
  assert.equal(quote.estimated, true);
});
check('正式净值读取默认不掺入估值，防止影响账户', () => {
  assert.deepEqual(getStrategyQuote({ dwjz: 1, jzrq: '2026-09-09', gsz: 2, gztime: '2026-09-10 10:00' }), {
    date: '2026-09-09',
    nav: 1
  });
});
check('当天正式净值公布后优先复核，不能再次叠加当天估算涨幅', () => {
  const quote = getStrategyQuote(
    { dwjz: 1.22, jzrq: '2026-09-10', gsz: 1.5, gszzl: 25, gztime: '2026-09-10 10:00' },
    [],
    { preferEstimate: true, now }
  );
  assert.deepEqual(quote, { date: '2026-09-10', nav: 1.22 });
});
check('历史数据已含当天正式净值时，也覆盖缓存中的估值', () => {
  const quote = getStrategyQuote(
    { dwjz: 1, jzrq: '2026-09-09', gsz: 1.5, gztime: '2026-09-10 10:00' },
    [{ date: '2026-09-10', unitNetValue: 1.21 }],
    { preferEstimate: true, now }
  );
  assert.deepEqual(quote, { date: '2026-09-10', nav: 1.21 });
});
check('昨日估值、未来日期、无时间戳及无效净值均不能用于当日预警', () => {
  const formal = { dwjz: 1, jzrq: '2026-09-09', gsz: 1.5, gztime: '2026-09-10 10:00' };
  for (const invalid of [
    { gztime: '2026-09-09 15:00' },
    { gztime: '2026-09-11 10:00' },
    { gztime: null },
    { gztime: '2026-09-10' },
    { gsz: '' },
    { gsz: -1 },
    { gsz: Infinity },
    { noValuation: true }
  ]) {
    assert.deepEqual(getStrategyQuote({ ...formal, ...invalid }, [], { preferEstimate: true, now }), {
      date: '2026-09-09',
      nav: 1
    });
  }
  assert.equal(
    getStrategyQuote({ ...formal, gztime: '2026-09-10 14:00' }, [], {
      preferEstimate: true,
      now: new Date('2026-09-10T12:00:00+08:00')
    }).estimated,
    undefined
  );
});
check('只提供涨跌幅而缺少估算净值时不在策略层猜测复利基准', () => {
  assert.deepEqual(
    getStrategyQuote({ dwjz: 1, jzrq: '2026-09-09', gszzl: 25, gztime: '2026-09-10 10:00' }, [], {
      preferEstimate: true,
      now
    }),
    { date: '2026-09-09', nav: 1 }
  );
});
check('历史报价按日期选最新值，不用过期的持仓缓存覆盖', () => {
  const quote = getStrategyQuote({ dwjz: 1.1, jzrq: '2026-09-01' }, [
    { date: '2026-09-10', unitNetValue: 1.3 },
    { date: '2026-09-09', unitNetValue: 1.2 }
  ]);
  assert.deepEqual(quote, { date: '2026-09-10', nav: 1.3 });
});
check('手填的金额按净值变化推算市值、收益和份额', () => {
  assert.deepEqual(calculateTrackedHolding({ amount: 1200, rate: 20, basisNav: 2, currentNav: 2.2 }), {
    amount: 1320,
    profit: 320,
    rate: 32,
    principal: 1000,
    share: 600,
    cost: 5 / 3
  });
  assert.deepEqual(calculateTrackedHolding({ amount: 1000, basisNav: 2, currentNav: 2 }), {
    amount: 1000,
    profit: 0,
    rate: 0,
    principal: 1000,
    share: 500,
    cost: 2
  });
  assert.equal(calculateTrackedHolding({ amount: '', basisNav: 2, currentNav: 2 }), null);
});

console.log(`报价与手填持仓检查：${passed} 项通过`);
