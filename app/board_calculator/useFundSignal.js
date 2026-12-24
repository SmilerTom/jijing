'use client';

import { useCallback, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { fetchFundHistory, fetchFundPingzhongdata, fetchFundTradeRules } from '@/app/api/fund';
import * as qk from '@/app/lib/query-keys';
import { storageStore, useStorageStore } from '@/app/stores/storageStore';
import { todaySignal, TREND_STATE, trendSignal } from './backtestEngine.mjs';
import {
  backtestStorageKey,
  cleanBacktestParams,
  describeSignal,
  describeTrend,
  isTrendRule,
  prepareBacktestData,
  resolveBacktestParams,
  trendTarget
} from './backtestSignal.mjs';
import { resolvePosition, shareBefore, shareWithPending, trackFullShare } from './decision.mjs';
import { getStrategyQuote } from './strategy.mjs';

const useLocalValues = create(() => ({}));

// 在别的标签页里换了规则或改了满仓，这一页跟着更新，免得两页建议不一样
if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key?.startsWith('board-')) useLocalValues.setState({ [key]: storageStore.getItem(key, null) });
  });
}

/** 按 key 读写本地存储；同一个 key 在首页、详情和驾驶舱里同时显示，改一处都更新。没存下来时 save 返回 false */
export function useStoredValue(key) {
  const changed = useLocalValues((s) => s[key]);
  const initial = useMemo(() => storageStore.getItem(key, null), [key]);
  const save = useCallback(
    (value) => {
      useLocalValues.setState({ [key]: value });
      try {
        storageStore.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },
    [key]
  );
  return [changed === undefined ? initial : changed, save];
}

/** 本基金选的规则参数；只有用户主动选或改时才保存 */
export function useBacktestParams(code) {
  const [saved, save] = useStoredValue(backtestStorageKey(code));
  const params = useMemo(() => resolveBacktestParams(saved), [saved]);
  const setParams = useCallback((patch) => save({ ...params, ...patch, picked: true }), [params, save]);
  return [params, setParams];
}

/** 回测和今日信号共用的数据：全部净值、赎回费档位、申购费率 */
export function useBacktestData(code) {
  const history = useQuery({
    queryKey: qk.fundHistory(code, 'all'),
    queryFn: () => fetchFundHistory(code, 'all'),
    staleTime: 10 * 60 * 1000
  });
  const rules = useQuery({
    queryKey: qk.fundTradeRules(code),
    queryFn: () => fetchFundTradeRules(code),
    staleTime: 24 * 60 * 60 * 1000
  });
  const profile = useQuery({
    queryKey: ['boardFundProfile', code],
    queryFn: () => fetchFundPingzhongdata(code),
    staleTime: 60 * 60 * 1000
  });
  const data = useMemo(
    () => prepareBacktestData(history.data, rules.data?.redeemRows, profile.data?.fund_Rate),
    [history.data, rules.data, profile.data]
  );
  // 接口出错时 fetchFundHistory 返回空数组而不抛错，空的一律当成没拿到，可以重试
  const empty = !history.data?.length;
  return { history, rules, profile, data, pending: empty && history.isFetching, failed: empty && !history.isFetching };
}

/**
 * 一只基金今天的建议，首页、基金详情和驾驶舱共用。
 * useEstimate 为 false 时（还没开盘）只用正式净值；typedShare 是没有持仓记录时手填的份额。
 */
export function useFundSignal(fund, { useEstimate, typedShare = 0 }) {
  const code = fund.code;
  const { history, rules, profile, data, pending, failed } = useBacktestData(code);
  const [rawParams] = useBacktestParams(code);
  const [savedPosition, savePosition] = useStoredValue(`board-position:${code}`);
  const { holdings, groupHoldings, pendingTrades, transactions } = useStorageStore(
    useShallow((s) => ({
      holdings: s.holdings,
      groupHoldings: s.groupHoldings,
      pendingTrades: s.pendingTrades,
      transactions: s.transactions?.[code]
    }))
  );
  const params = useMemo(() => cleanBacktestParams(rawParams), [rawParams]);
  const trend = isTrendRule(params);
  const quote = useMemo(
    () => (history.data ? getStrategyQuote(fund, history.data, { preferEstimate: useEstimate }) : null),
    [fund, history.data, useEstimate]
  );
  // 跟趋势只看净值；其他规则要回放买卖，得等费率也拿到
  const loading = pending || (!trend && (rules.isPending || profile.isPending));
  const signal = useMemo(() => {
    if (loading || !data || !quote) return null;
    return trend ? trendSignal(data, params, quote) : todaySignal(data, params, quote);
  }, [loading, data, quote, trend, params]);

  const booked = resolvePosition(code, holdings, groupHoldings)?.share || 0;
  const held = booked || typedShare;
  const share = quote ? Math.max(0, shareWithPending(held, pendingTrades, code, quote.nav)) : held;
  let position = savedPosition;
  // 手填的份额边打字边变，不拿来记满仓
  if (trend && signal && share > 0 && booked) {
    // 第一次见到就已经走弱：走弱后卖掉的（含等确认的）算回去，当时的份额才是满仓
    const weak = !savedPosition && signal.since && signal.state !== TREND_STATE.up;
    const first = weak ? { full: shareBefore(held, transactions, signal.since), last: share } : null;
    position = trackFullShare(savedPosition || first, share, trendTarget(signal, params));
  }
  useEffect(() => {
    if (position && position !== savedPosition) savePosition(position);
  }, [position, savedPosition, savePosition]);
  const full = position?.full || share;

  return useMemo(() => {
    if (failed) return { status: 'error', retry: history.refetch };
    if (loading) return { status: 'loading' };
    if (!signal) return { status: 'short', need: trend ? params.n : 30 };
    return {
      status: 'ready',
      data,
      params,
      signal,
      quote,
      share,
      full,
      view: trend ? describeTrend(signal, params, { share, full }) : describeSignal(signal, params, share * quote.nav),
      setFull: (next) => savePosition({ full: next, last: share })
    };
  }, [failed, history.refetch, loading, data, signal, trend, params, quote, share, full, savePosition]);
}
