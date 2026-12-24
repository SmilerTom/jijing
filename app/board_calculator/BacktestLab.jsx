'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip
} from 'chart.js';
import { Bar, Line } from 'react-chartjs-2';
import { max, min, omit } from 'lodash';
import { cn } from '@/lib/utils';
import { optimizeRobust, robustComboCount, similarOutlook, simulate } from './backtestEngine.mjs';
import { cleanBacktestParams, matchRule, RULES, TRIGGER_NAME, TRIGGERS } from './backtestSignal.mjs';
import { useBacktestData, useBacktestParams } from './useFundSignal';
import styles from './page.module.css';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Filler);

const RANGES = [
  ['all', '全部'],
  ['5', '近5年'],
  ['3', '近3年'],
  ['1', '近1年']
];
/** 图表默认显示的交易日数，约 1 年 */
const YEAR = 250;
const MIN_SPAN = 12;

function zoomAround(current, factor, anchorRatio, length) {
  if (length <= 1) return { start: 0, end: Math.max(0, length - 1) };
  const span = current.end - current.start + 1;
  const nextSpan = Math.min(length, Math.max(MIN_SPAN, Math.round(span * factor)));
  const anchor = current.start + Math.max(0, span - 1) * anchorRatio;
  const maxStart = Math.max(0, length - nextSpan);
  const start = Math.min(Math.max(0, Math.round(anchor - Math.max(0, nextSpan - 1) * anchorRatio)), maxStart);
  return { start, end: start + nextSpan - 1 };
}

function panRange(current, delta, length) {
  const span = current.end - current.start + 1;
  const start = Math.min(Math.max(0, current.start + delta), Math.max(0, length - span));
  return { start, end: start + span - 1 };
}

/** 上轨 / 下轨在当前触发方式和方向下的说法 */
const lineLabels = (p) => {
  const follow = p.direction === 'trend';
  const what =
    p.trigger === 'last'
      ? ['较上次成交价涨', '较上次成交价跌']
      : p.trigger === 'day'
        ? ['当日涨幅达到', '当日跌幅达到']
        : ['高于均线', '低于均线'];
  return [`上轨：${what[0]}${follow ? '买入' : '卖出'}`, `下轨：${what[1]}${follow ? '卖出' : '买回'}`];
};
const TYPE = { sell: '卖出', buy: '买入', stop: '止损清仓', reenter: '重新买入' };
const BATCHES = [
  [1, '全部机动仓'],
  [0.5, '1/2'],
  [0.333333, '1/3'],
  [0.2, '1/5'],
  [0.1, '1/10']
];
/** 自己调参数时的起点；常用的三条规则在 RULES */
const PRESETS = [
  [
    'band',
    '整仓均线带',
    { trigger: 'ma', direction: 'revert', n: 10, sell: 5, buy: 5, core: 70, batch: 1, buyback: 'lower' }
  ],
  ['follow', '顺势逐日 1/5', { trigger: 'ma', direction: 'trend', n: 10, sell: 3, buy: 3, core: 50, batch: 0.2 }],
  ['last', '上次成交 ±5%', { trigger: 'last', direction: 'revert', n: 20, sell: 5, buy: 5, core: 50, batch: 0.2 }],
  ['day', '当日涨跌 ±3%', { trigger: 'day', direction: 'revert', n: 20, sell: 3, buy: 3, core: 50, batch: 0.2 }],
  ['guard', '持有 + 20% 止损', { core: 100, stop: 20, n: 60 }]
];

const pct = (value, digits = 2) =>
  Number.isFinite(value) ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}%` : '--';
const yuan = (value) =>
  Number.isFinite(value)
    ? `¥${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
    : '--';
const signedYuan = (value) =>
  Number.isFinite(value) ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${yuan(value)}` : '—';
const ratio = (value) => (Number.isFinite(value) ? value.toFixed(2).replace('-', '−') : '--');
/** 一行说清一组参数：寻优结果和自己调的规则共用 */
const paramText = (p) =>
  [
    TRIGGER_NAME[p.trigger || 'ma'],
    p.direction === 'trend' ? '顺势' : '逆势',
    (p.trigger || 'ma') === 'ma' ? `${p.n}日` : '',
    `+${p.sell}/−${p.buy}%`,
    `底仓${p.core}%`,
    p.batch >= 1 ? '整仓' : `1/${Math.round(1 / p.batch)}`,
    p.direction === 'trend' && p.panic ? '急跌先买回' : '',
    p.buyback === 'ma' ? '回均线买' : '',
    p.trend ? '趋势过滤' : '',
    p.stop ? `止损${p.stop}%` : ''
  ]
    .filter(Boolean)
    .join(' · ');
const tone = (value) => (value > 0 ? styles.up : value < 0 ? styles.down : undefined);
/** 画布不支持 color-mix，把主题色 #rrggbb 转成带透明度的 rgba */
const alpha = (hex, a) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  return m
    ? `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`
    : `rgba(128, 128, 128, ${a})`;
};
const pctTick = (value) => `${value > 0 ? '+' : ''}${Number(value).toFixed(Math.abs(value) < 10 ? 1 : 0)}%`;

function useColors() {
  const [colors, setColors] = useState(null);
  useEffect(() => {
    const read = () => {
      const style = getComputedStyle(document.documentElement);
      const token = (name) => style.getPropertyValue(name).trim();
      setColors({
        nav: token('--text'),
        sell: token('--chart-5'),
        buy: token('--chart-2'),
        muted: token('--muted'),
        grid: token('--border'),
        card: token('--card'),
        text: token('--text'),
        danger: token('--danger'),
        success: token('--success'),
        primary: token('--primary')
      });
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return colors;
}

function NumberField({ id, label, value, onChange, min, max, step, suffix }) {
  return (
    <label className={styles.labField} htmlFor={id}>
      <span>{label}</span>
      <span className={styles.labInput}>
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(event.target.value === '' ? '' : Number(event.target.value))}
        />
        {suffix ? <em>{suffix}</em> : null}
      </span>
    </label>
  );
}

/** 纵轴贴着可见数据，刻度仍取整数；默认会为了凑整刻度空出一大截（如净值跌 30% 却画到 -200%） */
function fitAxis(...series) {
  const values = series.flat();
  const low = min(values);
  const high = max(values);
  const pad = (high - low) * 0.06 || 1;
  return { min: low - pad, max: high + pad };
}

function chartOptions(colors, format, tooltip, axis) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: false }, tooltip },
    scales: {
      x: {
        grid: { display: false },
        ticks: { color: colors.muted, maxTicksLimit: 6, maxRotation: 0, autoSkipPadding: 16 }
      },
      y: {
        ...axis,
        grid: { color: colors.grid },
        border: { display: false },
        ticks: { color: colors.muted, maxTicksLimit: 5, includeBounds: false, callback: format }
      }
    }
  };
}

const MARKS = {
  up: 'M5 1 9.5 9h-9z',
  down: 'M5 9 .5 1h9z',
  cross: 'm1.5 1.5 7 7m0-7-7 7',
  dot: 'M1 5a4 4 0 1 0 8 0 4 4 0 1 0-8 0'
};

function Legend({ items }) {
  const dash = { solid: '', dotted: '2 4', dashed: '10 4', dashdot: '10 3 2 3' };
  return (
    <ul className={styles.labLegend}>
      {items.map(([color, label, kind = 'solid']) => (
        <li key={label}>
          {MARKS[kind] ? (
            <svg width="10" height="10" aria-hidden="true">
              <path d={MARKS[kind]} fill={color} stroke={color} strokeWidth={kind === 'cross' ? 2 : 0} />
            </svg>
          ) : (
            <svg width="24" height="8" aria-hidden="true">
              <line
                x1="0"
                y1="4"
                x2="24"
                y2="4"
                stroke={color}
                strokeWidth={kind === 'solid' ? 3 : 2}
                strokeDasharray={dash[kind]}
              />
            </svg>
          )}
          {label}
        </li>
      ))}
    </ul>
  );
}

/** 说明文字默认收起 */
function Note({ title = '说明', children }) {
  return (
    <details className={styles.labNote}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

/** 收起时不渲染内容，图表只在打开后才画 */
function Fold({ title, hint, children }) {
  const [open, setOpen] = useState(false);
  return (
    <details className={styles.labFold} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {title} {hint ? <span>{hint}</span> : null}
      </summary>
      {open ? <div className={styles.labFoldBody}>{children}</div> : null}
    </details>
  );
}

/** 年化和回撤各占一行；给了同期持有，就在更好的数字后面打勾 */
function ReturnCell({ stats, hold }) {
  return (
    <>
      <span className={tone(stats.annual)}>
        {pct(stats.annual, 1)}
        {hold && stats.annual >= hold.annual ? ' ✓' : ''}
      </span>
      <small>
        回撤 {stats.dd.toFixed(1)}%{hold && stats.dd <= hold.dd ? ' ✓' : ''}
      </small>
    </>
  );
}

const HORIZONS = [
  [1, '次日'],
  [5, '5 日后'],
  [20, '20 日后']
];

/** 过去偏离程度和现在接近的日子，之后怎么走，与全部交易日对比 */
function Outlook({ outlook }) {
  const columns = HORIZONS.filter(([h]) => outlook.horizons[h]);
  const h5 = outlook.horizons[5] || outlook.horizons[1];
  const noEdge = h5 && Math.abs(h5.edge) < 0.5 && Math.abs(h5.similar.upRate - h5.base.upRate) < 5;
  const row = (label, pick, format, colored) => (
    <tr>
      <th scope="row">{label}</th>
      {columns.map(([h]) => {
        const value = pick(outlook.horizons[h]);
        return (
          <td key={h} className={colored ? tone(value) : undefined}>
            {format(value)}
          </td>
        );
      })}
    </tr>
  );
  const rate = (value) => `${value.toFixed(0)}%`;
  return (
    <div className={styles.signalOutlook}>
      <div className={styles.labSectionHead}>
        <span className={styles.signalEyebrow}>共 {outlook.neighbors} 天</span>
        {h5 ? <b>{noEdge ? '和平常差不多' : h5.edge > 0 ? '比平常强' : '比平常弱'}</b> : null}
      </div>
      <table className={styles.miniTable} aria-label="类似的日子之后的涨跌">
        <thead>
          <tr>
            <th />
            {columns.map(([h, label]) => (
              <th key={h} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {row('上涨概率', (o) => o.similar.upRate, rate)}
          {row('平常', (o) => o.base.upRate, rate)}
          {row('平均涨跌', (o) => o.similar.mean, pct, true)}
          {row('平常', (o) => o.base.mean, pct)}
        </tbody>
      </table>
    </div>
  );
}

/** 均线等要先攒够多少天的净值才能开始 */
const warmUp = (p) => p.n - 1 + (p.trend && p.direction !== 'trend' ? p.trendLookback : 0);

/** 每条规则从同一天开始回放才能比；历史太短、均线算不出的规则 stats 为 null */
function compareRules(data, from, params) {
  const active = matchRule(params);
  const custom = active === 'custom' ? params : params.custom;
  const rows = [...RULES, ...(custom ? [{ id: 'custom', name: '自己调的', params: custom }] : [])].map((rule) => ({
    ...rule,
    params: cleanBacktestParams({ ...params, ...rule.params })
  }));
  const last = data.nav.length - 1;
  const usable = rows.filter((row) => row.id !== 'hold' && warmUp(row.params) <= last - 30);
  const start = Math.max(from, 0, ...usable.map((row) => warmUp(row.params)));
  const run = (p) => simulate(data, p, { from: start, record: false });
  return {
    active,
    start,
    years: (data.day[last] - data.day[start]) / 365,
    rows: rows.map((row) => ({
      ...row,
      stats:
        row.id === 'hold'
          ? run({ ...row.params, n: 2, trend: false })?.hold
          : usable.includes(row)
            ? run(row.params)?.stats
            : null
    }))
  };
}

/** 选中哪条规则，首页和详情的建议就按哪条算 */
function RuleTable({ name, compare, onPick }) {
  const { rows, active, years } = compare;
  // 不满一年折成年化会很夸张，直接给区间收益
  const short = years < 1;
  return (
    <table className={cn(styles.miniTable, styles.ruleTable)} aria-label="规则对比">
      <thead>
        <tr>
          <th scope="col">规则</th>
          <th scope="col">{short ? '收益' : '年化'}</th>
          <th scope="col">最大回撤</th>
          <th scope="col">{short ? '买卖' : '每年买卖'}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((rule) => {
          const { id, stats } = rule;
          const gain = stats && (short ? stats.total : stats.annual);
          const trades = stats && (short ? stats.trades : stats.trades / years);
          return (
            <tr key={id} data-active={id === active}>
              <th scope="row">
                <label>
                  <input type="radio" name={name} checked={id === active} onChange={() => onPick(rule)} />
                  {rule.name}
                </label>
              </th>
              {stats ? (
                <>
                  <td className={tone(gain)}>{pct(gain, 1)}</td>
                  <td>{stats.dd.toFixed(1)}%</td>
                  <td>{trades ? `${trades.toFixed(trades < 10 && !short ? 1 : 0)} 次` : '—'}</td>
                </>
              ) : (
                <td colSpan={3}>净值历史不够</td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function BacktestLab({ fundId }) {
  const colors = useColors();
  const { history, rules, profile, data, pending, failed } = useBacktestData(fundId);
  const [params, setParams] = useBacktestParams(fundId);
  const [range, setRange] = useState('all');
  const [view, setView] = useState(null);
  const [rebase, setRebase] = useState(true);
  const [optimizer, setOptimizer] = useState({ status: 'idle', done: 0, total: 0, best: [] });
  const [optMode, setOptMode] = useState('daily');
  const runRef = useRef(0);
  const chartBoxRef = useRef(null);
  const dragRef = useRef(null);
  useEffect(
    () => () => {
      runRef.current += 1;
    },
    []
  );

  const from = useMemo(() => {
    if (!data || range === 'all') return 0;
    const last = data.dates.at(-1);
    const cutoff = `${Number(last.slice(0, 4)) - Number(range)}${last.slice(4)}`;
    return Math.max(
      0,
      data.dates.findIndex((date) => date >= cutoff)
    );
  }, [data, range]);
  const clean = useMemo(() => cleanBacktestParams(params), [params]);
  const compare = useMemo(() => (data ? compareRules(data, from, params) : null), [data, from, params]);
  const start = compare?.start ?? 0;
  const result = useMemo(
    () => (data && warmUp(clean) <= start ? simulate(data, clean, { from: start }) : null),
    [data, clean, start]
  );

  // 默认看最近 1 年；区间或规则变了就回到默认
  const windowKey = result ? `${result.start}-${result.end}` : '';
  const [seenKey, setSeenKey] = useState(windowKey);
  if (seenKey !== windowKey) {
    setSeenKey(windowKey);
    setView(null);
  }
  const length = result ? result.end - result.start + 1 : 0;
  const recent = useMemo(() => ({ start: Math.max(0, length - YEAR), end: Math.max(0, length - 1) }), [length]);
  const shown = view || recent;
  const zoomed = shown.start > 0 || shown.end < length - 1;

  const update = (key, value) => setParams({ [key]: value });
  /** 换成现成规则时，把自己调过的参数留着，随时能换回来 */
  const pickRule = ({ id }) => {
    // 问号不能省：React Compiler 会在渲染时就读这个值，而净值还没到时 compare 是空的
    const custom = compare?.active === 'custom' ? omit(params, ['custom', 'picked']) : params.custom;
    setParams({ ...(id === 'custom' ? custom : RULES.find((rule) => rule.id === id).params), custom });
  };
  const applyPreset = (preset) => setParams({ panic: 0, trend: false, stop: 0, ...preset });

  const follow = clean.direction === 'trend';
  // 一直持有没有买卖线
  const trades = clean.core < 100;
  const showBand = clean.trigger === 'ma' && trades;
  const charts = useMemo(() => {
    if (!result || !colors || !data) return null;
    const { log, curve, holdCurve } = result;
    const lo = result.start + shown.start;
    const hi = result.start + shown.end;
    const labels = data.dates.slice(lo, hi + 1);
    const ma = data.ma(clean.n);
    const base = rebase ? lo : result.start;
    const navBase = data.nav[base];
    const toPct = (value, b) => (Number.isFinite(value) ? (value / b - 1) * 100 : null);
    const pick = (fn) => labels.map((_, k) => fn(lo + k));
    const byIndex = new Map(log.map((trade) => [trade.i, trade]));
    const mark = (type) => pick((i) => (byIndex.get(i)?.type === type ? toPct(data.nav[i], navBase) : null));
    const markSet = (type, color, style, rotation = 0) => ({
      label: TYPE[type],
      data: mark(type),
      showLine: false,
      pointStyle: style,
      rotation,
      pointRadius: 6,
      pointHoverRadius: 8,
      backgroundColor: color,
      borderColor: colors.card,
      borderWidth: 1.5
    });
    const line = (label, values, color, extra = {}) => ({
      label,
      data: values,
      borderColor: color,
      backgroundColor: color,
      borderWidth: 1.4,
      pointRadius: 0,
      pointHoverRadius: 3,
      ...extra
    });
    const dayChange = (i) => (i > 0 ? (data.nav[i] / data.nav[i - 1] - 1) * 100 : null);
    const navTooltip = {
      filter: (item) => item.raw !== null,
      callbacks: {
        title: (items) => `${items[0].label}（相对 ${data.dates[base]}）`,
        label(item) {
          const i = lo + item.dataIndex;
          const trade = byIndex.get(i);
          if (trade && item.dataset.label === TYPE[trade.type]) {
            return `${TYPE[trade.type]} ${yuan(trade.amount)}${trade.pnl !== null ? `，盈亏 ${signedYuan(trade.pnl)}（${pct(trade.pnlRate)}）` : ''}`;
          }
          if (item.dataset.label === '累计涨跌')
            return [
              `净值 ${data.nav[i].toFixed(4)}，当日 ${pct(dayChange(i))}`,
              `累计 ${pct(item.raw)}${showBand ? `，偏离均线 ${pct((data.nav[i] / ma[i] - 1) * 100)}` : ''}`
            ];
          return `${item.dataset.label} ${pct(item.raw)}`;
        }
      }
    };
    const navLine = pick((i) => toPct(data.nav[i], navBase));
    const middle = pick((i) => toPct(ma[i], navBase));
    const upper = showBand ? pick((i) => toPct(ma[i] * (1 + clean.sell / 100), navBase)) : [];
    const lower = showBand ? pick((i) => toPct(ma[i] * (1 - clean.buy / 100), navBase)) : [];
    const sellLine = (values, extra) => line('卖出线', values, colors.sell, { borderDash: [10, 4], ...extra });
    const buyLine = (values, extra) => line('买回线', values, colors.buy, { borderDash: [10, 3, 2, 3], ...extra });
    // 顺势是涨上去买、跌下来卖，逆势反过来
    const [upperLine, lowerLine] = follow ? [buyLine, sellLine] : [sellLine, buyLine];
    const nav = {
      data: {
        labels,
        datasets: [
          markSet('sell', colors.sell, 'triangle', 180),
          markSet('buy', colors.buy, 'triangle'),
          markSet('stop', colors.danger, 'crossRot'),
          markSet('reenter', colors.primary, 'circle'),
          line('累计涨跌', navLine, colors.nav, { borderWidth: 2 }),
          line('均线', middle, colors.muted, { borderDash: [2, 4], borderWidth: 1.2 }),
          ...(showBand
            ? [upperLine(upper), lowerLine(lower, { fill: '-1', backgroundColor: alpha(colors.nav, 0.06) })]
            : [])
        ]
      },
      options: chartOptions(colors, pctTick, navTooltip, fitAxis(navLine, middle, upper, lower))
    };
    const dayValues = pick(dayChange);
    const daily = {
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: '当日涨跌',
            data: dayValues,
            backgroundColor: dayValues.map((v) => (v >= 0 ? colors.danger : colors.success)),
            borderWidth: 0,
            barPercentage: 1,
            categoryPercentage: 0.9
          },
          ...(clean.trigger === 'day'
            ? [
                upperLine(
                  labels.map(() => clean.sell),
                  { type: 'line', pointHoverRadius: 0 }
                ),
                lowerLine(
                  labels.map(() => -clean.buy),
                  { type: 'line', pointHoverRadius: 0 }
                )
              ]
            : [])
        ]
      },
      options: chartOptions(colors, pctTick, {
        filter: (item) => item.dataset.label === '当日涨跌' && item.raw !== null,
        callbacks: {
          label(item) {
            const trade = byIndex.get(lo + item.dataIndex);
            return `当日涨跌 ${pct(item.raw)}${trade ? `，${TYPE[trade.type]} ${yuan(trade.amount)}` : ''}`;
          }
        }
      })
    };
    const drawdown = (values) => {
      let peak = -Infinity;
      return Array.from(values, (v) => {
        peak = Math.max(peak, v);
        return -(1 - v / peak) * 100;
      }).slice(shown.start, shown.end + 1);
    };
    const dd = {
      data: {
        labels,
        datasets: [
          line('按规则操作', drawdown(curve), colors.primary, {
            fill: 'origin',
            backgroundColor: alpha(colors.danger, 0.14)
          }),
          line('一直持有', drawdown(holdCurve), colors.text, { borderDash: [10, 3, 2, 3], borderWidth: 1.2 })
        ]
      },
      options: chartOptions(colors, (v) => `${Math.round(v)}%`, {
        callbacks: { label: (item) => `${item.dataset.label} 距最高点 ${pct(item.raw, 1)}` }
      })
    };
    return {
      nav,
      daily,
      dd,
      rangeText: `${labels[0]} 至 ${labels.at(-1)} · ${labels.length} 个交易日`,
      base: data.dates[base]
    };
  }, [
    result,
    colors,
    data,
    shown.start,
    shown.end,
    rebase,
    clean.n,
    clean.sell,
    clean.buy,
    clean.trigger,
    follow,
    showBand
  ]);

  const hasCharts = Boolean(charts);
  useEffect(() => {
    const el = chartBoxRef.current;
    if (!el || !length) return undefined;
    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchor = rect.width ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 1;
      setView((current) => {
        return zoomAround(current || recent, event.deltaY > 0 ? 1.25 : 0.8, anchor, length);
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [length, recent, hasCharts]);

  const onKeyDown = (event) => {
    const span = shown.end - shown.start + 1;
    const step = Math.max(1, Math.round(span / 8));
    const actions = {
      '+': () => setView(zoomAround(shown, 2 / 3, 1, length)),
      '=': () => setView(zoomAround(shown, 2 / 3, 1, length)),
      '-': () => setView(zoomAround(shown, 1.5, 1, length)),
      ArrowLeft: () => setView(panRange(shown, -step, length)),
      ArrowRight: () => setView(panRange(shown, step, length)),
      Home: () => setView({ start: 0, end: length - 1 })
    };
    if (!actions[event.key]) return;
    event.preventDefault();
    actions[event.key]();
  };
  const onPointerDown = (event) => {
    if (event.button !== 0 || !zoomed) return;
    dragRef.current = { id: event.pointerId, x: event.clientX, view: shown, width: event.currentTarget.clientWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId || !drag.width) return;
    const span = drag.view.end - drag.view.start + 1;
    const delta = Math.round((-(event.clientX - drag.x) / drag.width) * span);
    if (delta) setView(panRange(drag.view, delta, length));
  };
  const endDrag = (event) => {
    if (dragRef.current?.id === event.pointerId) dragRef.current = null;
  };

  const runOptimizer = () => {
    if (!data) return;
    const run = ++runRef.current;
    const iterator = optimizeRobust(
      data,
      { cashYield: clean.cashYield, trendLookback: clean.trendLookback, timeoutDays: clean.timeoutDays },
      { from, topN: 5, mode: optMode }
    );
    setOptimizer({ status: 'running', done: 0, total: robustComboCount(optMode), best: [] });
    const pump = () => {
      if (run !== runRef.current) return;
      const deadline = performance.now() + 40;
      let step;
      do {
        step = iterator.next();
      } while (!step.done && !step.value.best && performance.now() < deadline);
      const value = step.value;
      if (value?.best) {
        setOptimizer({
          status: 'done',
          done: value.total,
          total: value.total,
          best: value.best,
          mid: data.dates[value.mid]
        });
        return;
      }
      if (value) setOptimizer((current) => ({ ...current, done: value.done }));
      setTimeout(pump, 0);
    };
    pump();
  };

  if (pending) return <p className={styles.riskMuted}>正在加载完整净值历史…</p>;
  if (!data)
    return (
      <p className={styles.riskMuted} role="status">
        {failed ? '净值历史没拿到。' : '净值历史不足 30 个交易日，暂不回测。'}
        {failed ? (
          <button type="button" className={styles.riskLink} onClick={() => history.refetch()}>
            重试
          </button>
        ) : null}
      </p>
    );

  const rule = compare.rows.find((row) => row.id === compare.active);
  const outlook = similarOutlook(data, data.nav.length - 1, clean.trigger === 'day' ? 'day' : clean.n);
  const exits = result ? result.log.filter((t) => t.pnl !== null) : [];
  const feeTotal = result ? result.log.reduce((sum, t) => sum + t.fee, 0) : 0;
  let lastExitNav = null;
  const logRows = result
    ? result.log.map((t) => {
        let change = null;
        if (t.pnl !== null) {
          change = t.pnlRate;
          lastExitNav = t.nav;
        } else if (lastExitNav) change = (t.nav / lastExitNav - 1) * 100;
        return { ...t, change };
      })
    : [];
  const lineLegend = [
    [colors?.sell, '卖出线', 'dashed'],
    [colors?.buy, '买回线', 'dashdot']
  ];

  return (
    <div className={styles.lab}>
      <div className={styles.labMain}>
        <section className={styles.labPane} aria-labelledby={`${fundId}-bt-chart`}>
          <div className={styles.labSectionHead}>
            <h4 id={`${fundId}-bt-chart`} className={styles.paneTitle}>
              {clean.trigger === 'ma' ? `净值和 ${clean.n} 日均线` : '净值走势'}
            </h4>
            {charts ? (
              <div className={styles.labSeg} role="group" aria-label="图表范围">
                {[
                  [60, '近60日'],
                  [YEAR, '近1年'],
                  [0, '全部']
                ]
                  .filter(([days]) => days < length)
                  .map(([days, label]) => {
                    const target = { start: days ? length - days : 0, end: length - 1 };
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={shown.start === target.start && shown.end === target.end}
                        onClick={() => setView(target)}
                      >
                        {label}
                      </button>
                    );
                  })}
                <button
                  type="button"
                  aria-label="放大"
                  onClick={() => setView(zoomAround(shown, 0.5, 1, length))}
                  disabled={shown.end - shown.start + 1 <= MIN_SPAN}
                >
                  ＋
                </button>
                <button
                  type="button"
                  aria-label="缩小"
                  onClick={() => setView(zoomAround(shown, 2, 1, length))}
                  disabled={!zoomed}
                >
                  −
                </button>
              </div>
            ) : null}
          </div>
          {charts ? (
            <>
              <div
                ref={chartBoxRef}
                className={cn(styles.labChart, zoomed && styles.labChartZoomed)}
                tabIndex={0}
                role="group"
                aria-label={`累计涨跌、均线、卖出线、买回线和买卖点，${charts.rangeText}。左右方向键平移，加减号缩放，Home 显示全部。`}
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onDoubleClick={() => setView(null)}
              >
                <Line data={charts.nav.data} options={charts.nav.options} />
              </div>
              <Legend
                items={[
                  [colors.nav, '净值'],
                  [colors.muted, `${clean.n} 日均线`, 'dotted'],
                  ...(showBand ? lineLegend : []),
                  ...(trades
                    ? [
                        [colors.sell, '卖出', 'down'],
                        [colors.buy, '买入', 'up']
                      ]
                    : []),
                  ...(clean.stop
                    ? [
                        [colors.danger, '止损', 'cross'],
                        [colors.primary, '重新买入', 'dot']
                      ]
                    : [])
                ]}
              />
            </>
          ) : (
            <p className={styles.riskMuted}>
              {warmUp(clean) > data.nav.length - 31
                ? `净值历史还不够算 ${clean.n} 日均线，可以先选别的规则。`
                : '这段时间太短，选长一点的区间。'}
            </p>
          )}
        </section>

        <section className={styles.labPane} aria-labelledby={`${fundId}-bt-rule`}>
          <div className={styles.labSectionHead}>
            <h4 id={`${fundId}-bt-rule`} className={styles.paneTitle}>
              按哪条规则提醒
            </h4>
            <div className={styles.labSeg} role="group" aria-label="回放区间">
              {RANGES.map(([key, label]) => (
                <button key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <RuleTable name={`${fundId}-bt-rule-option`} compare={compare} onPick={pickRule} />
          <p className={styles.ruleHint}>{rule.hint || paramText(clean)}</p>
          <p className={styles.riskMuted}>从 {data.dates[start]} 起回放，已扣申赎费。历史不代表以后。</p>
          <Note title="为什么默认跟趋势">
            <p>
              用 110 只基金 2003 年以来的净值回放过。和一直持有比，跟趋势年化平均高 1.3%，66%
              的基金跑赢，最大回撤中位数从 57% 降到 44%。涨卖跌买只有 28% 跑赢，平均每年少赚 0.5%。
            </p>
            <p>2019 年以前跟趋势的收益和持有差不多，好处主要是跌得少。样本是现在还在的基金，结果会偏乐观。</p>
          </Note>
        </section>
      </div>

      {result ? (
        <>
          <Fold title="交易记录" hint={`${result.log.length} 笔，按 1 万元回放`}>
            <p className={styles.riskMuted}>
              {result.log.length
                ? `卖出 ${exits.length} 次 · 盈利 ${exits.filter((t) => t.pnl > 0).length} 次 · 已实现 ${signedYuan(result.log.at(-1).realized)} · 费用 ${yuan(feeTotal)}`
                : '这条规则在区间内没有交易。'}
            </p>
            {logRows.length ? (
              <div
                className={cn(styles.tableScroll, styles.labLog)}
                role="region"
                aria-label="交易记录，可滚动"
                tabIndex={0}
              >
                <table className={styles.miniTable}>
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>操作</th>
                      <th>金额</th>
                      <th title="卖出：相对买入成本；买回：相对上次卖出价">涨跌幅</th>
                      <th>盈亏</th>
                      <th>费用</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...logRows].reverse().map((t) => (
                      <tr key={`${t.i}-${t.type}`}>
                        <td>{t.d}</td>
                        <td className={t.type === 'buy' || t.type === 'reenter' ? styles.buy : styles.sell}>
                          {TYPE[t.type]}
                        </td>
                        <td>{yuan(t.amount)}</td>
                        <td className={tone(t.change)}>{t.change === null ? '—' : pct(t.change)}</td>
                        <td className={tone(t.pnl)}>{t.pnl === null ? '—' : signedYuan(t.pnl)}</td>
                        <td>{t.fee > 0.005 ? `¥${t.fee.toFixed(2)}` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <p className={styles.riskMuted}>
              卖出的涨跌幅相对买入成本，买回的相对上次卖出价。按当日正式净值成交，申购费{' '}
              {(Number(profile.data?.fund_Rate) || 0).toFixed(2)}%，赎回费
              {rules.data?.redeemRows?.length ? '按持有天数分档' : '规则没拿到，按 0 计'}。
            </p>
          </Fold>

          <Fold title="回撤和更多数据">
            <div className={styles.tableScroll} role="region" aria-label="当前规则与一直持有对比" tabIndex={0}>
              <table className={styles.miniTable}>
                <thead>
                  <tr>
                    <th>方案</th>
                    <th>区间收益</th>
                    <th>年化</th>
                    <th>最大回撤</th>
                    <th>卡玛</th>
                    <th>夏普</th>
                    <th>交易</th>
                    <th>平均仓位</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    [rule.name, result.stats],
                    ['一直持有', { ...result.hold, exposure: 100 }]
                  ].map(([label, m], index) => (
                    <tr key={index}>
                      <td>{label}</td>
                      <td className={tone(m.total)}>{pct(m.total)}</td>
                      <td className={tone(m.annual)}>{pct(m.annual)}</td>
                      <td>{m.dd.toFixed(2)}%</td>
                      <td>{ratio(m.calmar)}</td>
                      <td>{ratio(m.sharpe)}</td>
                      <td>{m.trades}</td>
                      <td>{Number.isFinite(m.exposure) ? `${m.exposure.toFixed(0)}%` : '--'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {charts ? (
              <>
                <p className={styles.labChartTitle}>回撤（离最高点）</p>
                <Legend
                  items={[
                    [colors.primary, '按规则操作'],
                    [colors.text, '一直持有', 'dashdot']
                  ]}
                />
                <div className={cn(styles.labChart, styles.labChartLow)} aria-label="距最高点的回撤">
                  <Line data={charts.dd.data} options={charts.dd.options} />
                </div>
                <p className={styles.labChartTitle}>
                  每日涨跌幅{clean.trigger === 'day' ? `（触发线 +${clean.sell}% / −${clean.buy}%）` : ''}
                </p>
                <div className={cn(styles.labChart, styles.labChartDaily)} aria-label="每日涨跌幅">
                  <Bar data={charts.daily.data} options={charts.daily.options} />
                </div>
                <label className={styles.labCheck}>
                  <input type="checkbox" checked={rebase} onChange={(event) => setRebase(event.target.checked)} />
                  净值图的左边从 0% 算起
                </label>
                <p className={styles.riskMuted}>图表范围 {charts.rangeText}。放大后可拖动平移，Ctrl/⌘ + 滚轮缩放。</p>
              </>
            ) : null}
          </Fold>
        </>
      ) : null}

      {outlook ? (
        <Fold
          title="历史上类似的日子"
          hint={clean.trigger === 'day' ? '当日涨跌和现在接近' : `离 ${clean.n} 日均线和现在差不多远`}
        >
          <Outlook outlook={outlook} />
        </Fold>
      ) : null}

      <Fold title="自己调参数">
        <div className={styles.labToolbar}>
          <span className={styles.labGroupLabel}>套用</span>
          <div className={styles.labSeg} role="group" aria-label="快速套用">
            {PRESETS.map(([key, label, preset]) => (
              <button key={key} type="button" onClick={() => applyPreset(preset)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.labGrid}>
          <label className={styles.labField} htmlFor={`${fundId}-bt-trigger`}>
            <span>触发方式</span>
            <select
              id={`${fundId}-bt-trigger`}
              value={clean.trigger}
              onChange={(event) => update('trigger', event.target.value)}
            >
              {TRIGGERS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.labField} htmlFor={`${fundId}-bt-direction`}>
            <span>方向</span>
            <select
              id={`${fundId}-bt-direction`}
              value={clean.direction}
              onChange={(event) => update('direction', event.target.value)}
            >
              <option value="revert">涨卖跌买</option>
              <option value="trend">涨买跌卖</option>
            </select>
          </label>
          <NumberField
            id={`${fundId}-bt-core`}
            label="底仓比例"
            value={params.core}
            onChange={(v) => update('core', v)}
            min="0"
            max="100"
            step="5"
            suffix="%"
          />
          <label className={styles.labField} htmlFor={`${fundId}-bt-batch`}>
            <span>每次交易</span>
            <select
              id={`${fundId}-bt-batch`}
              value={String(
                BATCHES.reduce((a, [b]) => (Math.abs(b - params.batch) < Math.abs(a - params.batch) ? b : a), 1)
              )}
              onChange={(event) => update('batch', Number(event.target.value))}
            >
              {BATCHES.map(([value, label]) => (
                <option key={value} value={String(value)}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <NumberField
            id={`${fundId}-bt-n`}
            label={clean.trigger === 'ma' ? '参考均线（每天都判断）' : '参考均线（图表、趋势过滤用）'}
            value={params.n}
            onChange={(v) => update('n', v)}
            min="2"
            max="500"
            step="1"
            suffix="日"
          />
          <NumberField
            id={`${fundId}-bt-sell`}
            label={lineLabels(clean)[0]}
            value={params.sell}
            onChange={(v) => update('sell', v)}
            min="0.5"
            max="80"
            step="0.5"
            suffix="%"
          />
          <NumberField
            id={`${fundId}-bt-buy`}
            label={lineLabels(clean)[1]}
            value={params.buy}
            onChange={(v) => update('buy', v)}
            min="0"
            max="60"
            step="0.5"
            suffix="%"
          />
          {follow && clean.trigger === 'ma' ? (
            <NumberField
              id={`${fundId}-bt-panic`}
              label="急跌先买回（0 关）"
              value={params.panic}
              onChange={(v) => update('panic', v)}
              min="0"
              max="6"
              step="0.5"
              suffix="倍"
            />
          ) : null}
          {!follow && clean.trigger === 'ma' ? (
            <label className={styles.labField} htmlFor={`${fundId}-bt-buyback`}>
              <span>买回规则</span>
              <select
                id={`${fundId}-bt-buyback`}
                value={params.buyback}
                onChange={(event) => update('buyback', event.target.value)}
              >
                <option value="lower">跌到买回线</option>
                <option value="ma">回到均线</option>
                <option value="timeout">买回线或超时</option>
              </select>
            </label>
          ) : null}
          {!follow && clean.trigger === 'ma' && params.buyback === 'timeout' ? (
            <NumberField
              id={`${fundId}-bt-timeout`}
              label="超时买回"
              value={params.timeoutDays}
              onChange={(v) => update('timeoutDays', v)}
              min="1"
              max="720"
              step="1"
              suffix="天"
            />
          ) : null}
          <NumberField
            id={`${fundId}-bt-stop`}
            label="回撤止损（0 关）"
            value={params.stop}
            onChange={(v) => update('stop', v)}
            min="0"
            max="90"
            step="1"
            suffix="%"
          />
          <NumberField
            id={`${fundId}-bt-cash`}
            label="现金年化"
            value={params.cashYield}
            onChange={(v) => update('cashYield', v)}
            min="0"
            max="10"
            step="0.1"
            suffix="%"
          />
          {!follow ? (
            <label className={styles.labCheck}>
              <input
                type="checkbox"
                checked={Boolean(params.trend)}
                onChange={(event) => update('trend', event.target.checked)}
              />
              均线向上时不卖
            </label>
          ) : null}
          {!follow && params.trend ? (
            <NumberField
              id={`${fundId}-bt-lookback`}
              label="方向回看"
              value={params.trendLookback}
              onChange={(v) => update('trendLookback', v)}
              min="1"
              max="250"
              step="1"
              suffix="日"
            />
          ) : null}
        </div>

        <section className={styles.labSection} aria-labelledby={`${fundId}-bt-opt`}>
          <div className={styles.labSectionHead}>
            <h4 id={`${fundId}-bt-opt`} className={styles.paneTitle}>
              让程序挑参数
            </h4>
            <div className={styles.labSeg}>
              <div className={styles.labSeg} role="group" aria-label="寻优范围">
                {[
                  ['daily', '每日交易'],
                  ['all', '全部周期']
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={optMode === key}
                    disabled={optimizer.status === 'running'}
                    onClick={() => setOptMode(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={runOptimizer} disabled={optimizer.status === 'running'}>
                {optimizer.status === 'running'
                  ? `计算中 ${Math.round((optimizer.done / optimizer.total) * 100)}%`
                  : '开始寻优'}
              </button>
            </div>
          </div>
          <p className={styles.riskMuted}>
            挑出来的参数多半只是碰巧：在 110 只基金上试过，前段年化平均比持有高 3.8%，后段反而低 1.6%。
          </p>
          {optimizer.status === 'running' ? (
            <div className={styles.labProgress} aria-hidden="true">
              <i style={{ width: `${(optimizer.done / optimizer.total) * 100}%` }} />
            </div>
          ) : null}
          {optimizer.status === 'done' ? (
            optimizer.best.length ? (
              <>
                <table className={cn(styles.miniTable, styles.optTable)} aria-label="寻优结果">
                  <thead>
                    <tr>
                      <th>参数</th>
                      <th>前段年化</th>
                      <th>后段年化</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {optimizer.best.map((item, index) => (
                      <tr key={index}>
                        <td>{paramText(item.params)}</td>
                        <td>
                          <ReturnCell stats={item.inSample} />
                        </td>
                        <td>{item.outSample ? <ReturnCell stats={item.outSample} hold={item.holdOut} /> : '--'}</td>
                        <td>
                          <button type="button" className={styles.segButton} onClick={() => applyPreset(item.params)}>
                            应用
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className={styles.riskMuted}>
                  后段从 {optimizer.mid} 开始，不参与排名。
                  {optimizer.best[0].holdOut
                    ? `✓ 表示好于同期一直持有（年化 ${pct(optimizer.best[0].holdOut.annual, 1)}，回撤 ${optimizer.best[0].holdOut.dd.toFixed(1)}%）。`
                    : ''}
                </p>
              </>
            ) : (
              <p className={styles.riskMuted}>前段没有平均仓位不低于 60% 的组合，试试选更长的区间。</p>
            )
          ) : null}
          <Note title="怎么挑">
            <p>
              共 {robustComboCount(optMode).toLocaleString('zh-CN')} 组参数（含 0/15/25% 止损），
              {optMode === 'daily'
                ? '试偏离 5/10/20 日均线、相对上次成交价、当日涨跌幅三种触发方式。'
                : '均线周期包含 60–250 日长均线。'}
            </p>
            <p>只用前 70% 历史挑选：平均仓位不低于 60%，按卡玛比率排序。后 30% 只用来检验。</p>
          </Note>
        </section>
      </Fold>
    </div>
  );
}
