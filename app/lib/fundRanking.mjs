const num = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

export const SHARE_CLASSES = ['C', 'A', 'E', 'D', '其他', '全部'];
/** 榜单的时间列；sc 是接口的排序字段，今日没有对应字段，要取全市场自己排 */
export const PERIODS = [
  { key: 'day', label: '今日' },
  { key: 'week', label: '近 1 周', sc: 'z' },
  { key: 'month', label: '近 1 月', sc: '1y' },
  { key: 'quarter', label: '近 3 月', sc: '3y' },
  { key: 'year', label: '近 1 年', sc: '1n' }
];
export const FUND_TYPES = ['全部', '股票', '混合', '指数', '债券', 'FOF'];

// 末尾单独的字母才是份额；ETF、FOF、LOF 这类缩写不算
const SHARE = /(?<![A-Z])[A-Z]$/;
const shareOf = (name) => name.match(SHARE)?.[0] || '';

/**
 * 天天基金选基接口的原始行（逗号分隔）→ 列表行。
 * 净值比榜单最新日期旧 10 天以上的不要：它的「近 1 月」不是现在的近 1 月
 */
export const parseRankedFunds = (lines) => {
  const rows = (lines || []).flatMap((line) => {
    const f = String(line).split(',');
    if (!f[0] || !f[1] || !f[15]) return [];
    return [
      {
        code: f[0],
        name: f[1],
        pinyin: f[2],
        type: f[3],
        share: shareOf(f[1]),
        week: num(f[5]),
        month: num(f[6]),
        quarter: num(f[7]),
        year: num(f[9]),
        date: f[15],
        nav: num(f[16]),
        day: num(f[17])
      }
    ];
  });
  const latest = rows.reduce((max, row) => (row.date > max ? row.date : max), '');
  return rows.filter((row) => Date.parse(latest) - Date.parse(row.date) <= 10 * 86400000);
};

/** 按某个时间从高到低排，没有数据的排最后。今日只认今天的净值，还没公布的一律为 null */
export const sortRankedFunds = (rows, period, today) => {
  const value = (row) => row[period] ?? -Infinity;
  return rows
    .map((row) => (row.date === today ? row : { ...row, navDay: row.day, day: null }))
    .sort((a, b) => (value(a) === value(b) ? 0 : value(b) - value(a)));
};

/** 看全部份额又没搜索时，同一只基金的 A/C 等只留排在最前的一个 */
export const filterRankedFunds = (rows, { share, type, query }) => {
  const words = String(query || '')
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean);
  const matched = rows.filter(
    (row) =>
      (share === '全部' || (share === '其他' ? !['A', 'C', 'D', 'E'].includes(row.share) : row.share === share)) &&
      (type === '全部' || row.type.startsWith(type)) &&
      words.every(
        (word) => row.code.includes(word) || row.name.toUpperCase().includes(word) || row.pinyin.includes(word)
      )
  );
  if (share !== '全部' || words.length) return matched;
  const seen = new Set();
  return matched.filter((row) => {
    const key = row.name.replace(SHARE, '');
    return !seen.has(key) && seen.add(key);
  });
};
