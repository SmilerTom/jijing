'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, Check, Plus } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { fetchFundRanking, fetchTodayEstimates } from '../api/fund';
import { useStoredValue } from '../board_calculator/useFundSignal';
import { FUND_TYPES, PERIODS, SHARE_CLASSES, filterRankedFunds, sortRankedFunds } from '../lib/fundRanking.mjs';
import * as qk from '../lib/query-keys';
import { useStorageStore } from '../stores';
import SearchFund from './SearchFund';
import styles from './MonthlyTopFunds.module.css';

const PAGE = 20;
const HOUR = 60 * 60 * 1000;
// 主动基金的估值只能逐只取，盘中按今日排时只在这么多只里比
const POOL = 60;

function Rate({ value }) {
  if (value === null) return '-';
  return (
    <span className={value > 0 ? 'up' : value < 0 ? 'down' : ''}>
      {value > 0 ? '+' : ''}
      {value.toFixed(2)}%
    </span>
  );
}

function Choices({ label, options, value, onChange, format = (option) => option }) {
  return (
    <div className={styles.choices} role="group" aria-label={label}>
      <span aria-hidden="true">{label}</span>
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={option === value} onClick={() => onChange(option)}>
          {format(option)}
        </button>
      ))}
    </div>
  );
}

const useRanking = (sc, enabled) =>
  useQuery({
    queryKey: qk.fundRanking(sc),
    queryFn: () => fetchFundRanking(sc),
    enabled,
    staleTime: sc === 'all' ? HOUR : HOUR / 6,
    gcTime: HOUR,
    retry: 1
  });

/** 基金涨幅榜，点时间列排序（默认近 1 月），可按份额、类型筛选和搜索。数据来自公开接口，不需要登录。
 * sessionDate 是今天的日期，没开盘或休市时为空，此时今日列都是 -；开盘后先显示估值，公布净值后显示净值 */
export default function MonthlyTopFunds({ isActive, sessionDate, onAddFund, onOpenFund }) {
  const [savedShare, setShare] = useStoredValue('monthly-top-share');
  const share = SHARE_CLASSES.includes(savedShare) ? savedShare : 'C';
  const [period, setPeriod] = useState('month');
  const [type, setType] = useState('全部');
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim());
  const [limit, setLimit] = useState(PAGE);
  const funds = useStorageStore((s) => s.funds);

  // 按今日排：多数基金公布了当天净值后按净值排全市场；之前只能在近 1 月靠前的里面按估值排
  const byDay = period === 'day';
  const sc = PERIODS.find((item) => item.key === period).sc || '1y';
  const top = useRanking(sc, !!isActive);
  const published =
    !!sessionDate && !!top.data && top.data.filter((fund) => fund.date === sessionDate).length > top.data.length / 2;
  // 只看 A/C 时前 1000 名够用；按当天净值排、其他筛选和搜索要全市场数据（约 3MB），用到才下载
  const needFull = (byDay && published) || type !== '全部' || query !== '' || !['A', 'C', '全部'].includes(share);
  const all = useRanking('all', !!isActive && needFull);
  const { data, isPending, isError, isFetching, refetch } = needFull || all.data ? all : top;

  const byEstimate = byDay && !published;
  const ranked = useMemo(
    () =>
      filterRankedFunds(sortRankedFunds(data || [], byEstimate ? 'month' : period, sessionDate), {
        share,
        type,
        query
      }),
    [data, byEstimate, period, sessionDate, share, type, query]
  );
  const pool = byEstimate ? ranked.slice(0, POOL) : ranked;
  const codes = (byEstimate ? pool : pool.slice(0, limit)).filter((fund) => fund.day === null).map((fund) => fund.code);
  // staleTime 为 0：每次进到这个页面都会重新取一次，停留期间不自动刷新
  const estimates = useQuery({
    queryKey: qk.todayEstimate(sessionDate, codes.join(',')),
    queryFn: () => fetchTodayEstimates(codes, sessionDate),
    enabled: !!isActive && !!sessionDate && codes.length > 0,
    staleTime: 0,
    placeholderData: keepPreviousData
  });
  const today = (fund) => fund.day ?? (sessionDate ? estimates.data?.[fund.code]?.pct : null) ?? null;
  const list = byEstimate ? [...pool].sort((a, b) => (today(b) ?? -Infinity) - (today(a) ?? -Infinity) || 0) : pool;
  const estimateTime = codes.reduce((max, code) => {
    const time = estimates.data?.[code]?.time || '';
    return time > max ? time : max;
  }, '');
  const todayNote = !sessionDate
    ? byDay && data && '还没开盘或今天休市，没有今日数据。'
    : codes.length === 0
      ? ''
      : estimates.isFetching
        ? '正在取今日估值…'
        : published
          ? estimateTime && `还没公布净值的，「今日」显示 ${estimateTime} 的估值。`
          : estimateTime
            ? `「今日」是 ${estimateTime} 的盘中估值，点「今日」刷新。${byEstimate ? `只在近 1 月前 ${POOL} 只里排。` : ''}`
            : '今日估值没拿到，点「今日」重试。';
  const date = useMemo(() => (data || []).reduce((max, fund) => (fund.date > max ? fund.date : max), ''), [data]);
  const added = new Set((funds || []).map((fund) => fund.code));
  const change = (set) => (value) => {
    set(value);
    setLimit(PAGE);
  };

  return (
    <section className={cn('glass', styles.card)} aria-labelledby="monthly-top-title">
      <div className={styles.head}>
        <h2 id="monthly-top-title">基金涨幅榜</h2>
        {date ? <span>截至 {date.slice(5)}</span> : null}
      </div>
      <SearchFund value={search} onSearch={change(setSearch)} placeholder="搜索基金名称、代码或拼音首字母" />
      <Choices
        label="份额"
        options={SHARE_CLASSES}
        value={share}
        onChange={change(setShare)}
        format={(option) => (option.length === 1 ? `${option} 类` : option)}
      />
      <Choices label="类型" options={FUND_TYPES} value={type} onChange={change(setType)} />
      {todayNote ? (
        <p className={styles.note} role="status">
          {todayNote}
        </p>
      ) : null}
      {/* 窄屏把行改成网格，会丢掉表格语义，所以显式写 role */}
      <table className={styles.table} role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              基金
            </th>
            {PERIODS.map(({ key, label }) => (
              <th
                key={key}
                scope="col"
                role="columnheader"
                className={key === period ? styles.sorted : undefined}
                aria-sort={key === period ? 'descending' : undefined}
              >
                <button
                  type="button"
                  title={`按${label}从高到低排`}
                  onClick={() => {
                    change(setPeriod)(key);
                    if (key !== 'day' || !sessionDate) return;
                    if (byDay) refetch();
                    if (codes.length) estimates.refetch();
                  }}
                >
                  {label}
                  {key === period ? <ArrowDown size={12} aria-hidden="true" /> : null}
                </button>
              </th>
            ))}
            <th scope="col" role="columnheader">
              <span className="sr-only">添加</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {list.slice(0, limit).map((fund, index) => (
            <tr key={fund.code} role="row">
              <td role="cell">
                <div className={styles.fund}>
                  <span className={styles.rank}>{index + 1}</span>
                  <button type="button" className={styles.name} onClick={() => onOpenFund(fund)}>
                    {fund.name}
                    <small>
                      {fund.code} · {fund.type.split('-')[0]}
                    </small>
                  </button>
                </div>
              </td>
              {PERIODS.map(({ key }) => (
                <td key={key} role="cell" className={key === period ? styles.sorted : undefined}>
                  <Rate value={key === 'day' ? today(fund) : fund[key]} />
                </td>
              ))}
              <td role="cell">
                <button
                  type="button"
                  className={styles.add}
                  disabled={added.has(fund.code)}
                  aria-label={`${added.has(fund.code) ? '已添加' : '添加'}${fund.name}`}
                  title={added.has(fund.code) ? '已添加' : '添加'}
                  onClick={() => onAddFund({ code: fund.code, name: fund.name })}
                >
                  {added.has(fund.code) ? <Check size={16} /> : <Plus size={16} />}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {isPending ? (
        <div className={styles.loading} role="status">
          <span>{needFull ? '正在加载全市场基金，第一次要几秒…' : '正在加载…'}</span>
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-9 w-full" />
          ))}
        </div>
      ) : isError && !data ? (
        <p className={styles.empty} role="alert">
          涨幅榜没拿到。
          <button type="button" disabled={isFetching} onClick={() => refetch()}>
            {isFetching ? '正在重试…' : '重试'}
          </button>
        </p>
      ) : list.length ? (
        <div className={styles.foot}>
          <span>涨得多不代表接下来还会涨，仅供参考。海外（QDII）基金大多不在榜内。</span>
          {list.length > limit ? (
            <button type="button" onClick={() => setLimit(limit + PAGE)}>
              再看 {Math.min(PAGE, list.length - limit)} 只
            </button>
          ) : null}
        </div>
      ) : (
        <p className={styles.empty} role="status">
          没有符合条件的基金。
          {share !== '全部' || type !== '全部' ? (
            <button
              type="button"
              onClick={() => {
                setShare('全部');
                setType('全部');
              }}
            >
              在全部份额和类型里找
            </button>
          ) : null}
        </p>
      )}
    </section>
  );
}
