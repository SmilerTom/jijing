import assert from 'node:assert/strict';
import { filterRankedFunds, parseRankedFunds, sortRankedFunds } from './fundRanking.mjs';

const line = (code, name, pinyin, type, month, { year = '', date = '2026-12-24' } = {}) =>
  [code, name, pinyin, type, '', '1', month, '2', '3', year, '', '', '', '', '1', date, '1.5', '0.5'].join(',');
const rows = parseRankedFunds([
  line('000001', '甲混合A', 'JHHA', '混合型-偏股', '20'),
  line('000002', '甲混合C', 'JHHC', '混合型-偏股', '19', { year: '-3' }),
  line('000003', '乙ETF', 'YETF', '指数型-股票', '18'),
  line('000004', '丙债券(LOF)E', 'BZQLOFE', '债券型-长债', '17'),
  line('000005', '丁股票C', 'DGPC', '股票型', '16'),
  line('000006', '停更C', 'TGC', '股票型', '90', { date: '2026-07-28' }),
  line('000007', '新基金C', 'XJJC', '指数型-股票', '', { date: '2026-12-23' })
]);
const codes = (options) =>
  filterRankedFunds(rows, { share: '全部', type: '全部', query: '', ...options }).map((row) => row.code);

assert.equal(rows.length, 6, '净值停更的不进榜');
assert.equal(rows[0].year, null, '没有近 1 年数据时不能当成 0');
assert.equal(rows[1].year, -3);
assert.deepEqual(codes({ share: 'C' }), ['000002', '000005', '000007']);
assert.deepEqual(codes({ share: '其他' }), ['000003'], 'ETF 的 F 不是份额');
assert.deepEqual(codes({ share: 'E' }), ['000004']);
assert.deepEqual(codes({}), ['000001', '000003', '000004', '000005', '000007'], '全部份额时同一只基金只留一个');
assert.deepEqual(codes({ query: '甲' }), ['000001', '000002'], '搜索时各份额都要能找到');
assert.deepEqual(codes({ share: 'C', type: '股票' }), ['000005']);
assert.deepEqual(codes({ query: 'jhh c' }), ['000002']);
assert.deepEqual(codes({ query: '0005' }), ['000005']);
const byMonth = sortRankedFunds([...rows].reverse(), 'month', '2026-12-24');
assert.deepEqual(
  byMonth.map((row) => row.code),
  ['000001', '000002', '000003', '000004', '000005', '000007'],
  '没有数据的排最后'
);
assert.equal(byMonth[0].day, 0.5);
assert.equal(byMonth[5].day, null, '不是今天的净值不能当今日涨跌');
assert.equal(
  sortRankedFunds(rows, 'day', '2026-12-25').every((row) => row.day === null),
  true
);
assert.deepEqual(parseRankedFunds(null), []);
console.log('fund ranking checks passed');
