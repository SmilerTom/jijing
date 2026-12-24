'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { isArray, isNumber, isObject, isString, pick } from 'lodash';
import {
  fetchFundData,
  fetchFundHistory,
  fetchFundPingzhongdata,
  fetchFundTradeRules,
  fetchIndexKlines
} from '@/app/api/fund';
import { Verdict } from '@/app/components/FundVerdict';
import { TrashIcon } from '@/app/components/Icons';
import { useHoldingProfit } from '@/app/hooks/useHoldingProfit';
import { useTradingDay } from '@/app/hooks/useTradingDay';
import * as qk from '@/app/lib/query-keys';
import { storageStore, useStorageStore } from '@/app/stores/storageStore';
import { calculateTrackedHolding, getStrategyQuote } from './strategy.mjs';
import { applyTradeToBook, parseRedemptionTiers, pickTradeBook, resolvePosition } from './decision.mjs';
import {
  PERIODS,
  calendarYearReturns,
  computeMetrics,
  flowsFromTransactions,
  klinesToSeries,
  slicePeriod,
  toAdjustedSeries,
  worstWindows,
  xirr
} from './analytics.mjs';
import { simulate } from './backtestEngine.mjs';
import { isTrendRule, ruleName } from './backtestSignal.mjs';
import BacktestLab from './BacktestLab';
import PerformancePanel from './PerformancePanel';
import PortfolioPanel from './PortfolioPanel';
import ProfilePanel from './ProfilePanel';
import { downloadReport } from './report.mjs';
import MarketAnalysis, { SignalReview } from './RiskPanel';
import DecisionCard from './DecisionCard';
import Tabs from './Tabs';
import { useFundSignal } from './useFundSignal';
import { useSignalLog } from './useSignalLog';
import styles from './page.module.css';

const BENCHMARK_SECID = '1.000300';
const pad = (value) => String(value).padStart(2, '0');
const localDateTime = () => {
  const date = new Date();
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const displayDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '--'
    : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const dateKeyFromRow = (row) => {
  if (isString(row?.dateKey) && /^\d{4}-\d{2}-\d{2}$/.test(row.dateKey)) return row.dateKey;
  if (!isString(row?.date) || !/^\d{2}-\d{2}/.test(row.date)) return null;
  return `${new Date().getFullYear()}-${row.date.slice(0, 5)}`;
};
const summarizeRows = (rows, dailyChangeByDate) => {
  let cumulative = 0;
  return rows.map((row) => {
    cumulative += (row.type === 'buy' ? 1 : -1) * Number(row.amount);
    return { ...row, cumulative, dailyChange: dailyChangeByDate.get(dateKeyFromRow(row)) };
  });
};
const formatMoney = (value) => (Number.isFinite(value) ? `¥${value.toFixed(2)}` : '--');
const formatRate = (value) => (Number.isFinite(value) ? `${value >= 0 ? '+' : ''}${value.toFixed(2)}%` : '--');
const hasNumber = (value) => value !== '' && Number.isFinite(Number(value));
const inputValue = (value) => (value === '' || isString(value) || isNumber(value) ? String(value) : '');
const persistManualHolding = (setHoldings, fundId, share, cost) => {
  if (!(share > 0) || !(cost > 0)) return;
  setHoldings((current) => {
    if (current?.[fundId]) return current;
    return { ...current, [fundId]: { share: Number(share.toFixed(6)), cost } };
  });
};

export default function FundTradingBoard({ fundId, fundName, embedded = false }) {
  const {
    funds,
    holdings,
    groupHoldings,
    transactions,
    setHoldings,
    setGroupHoldings,
    setTransactions,
    initFunds,
    initHoldings,
    initGroupHoldings,
    initTransactions,
    initFundDividends
  } = useStorageStore();
  const { getHoldingProfit } = useHoldingProfit({ activeGroupId: null });
  const { isTradingDay, sessionDate } = useTradingDay();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [profit, setProfit] = useState('');
  const [rate, setRate] = useState('');
  const [basisNav, setBasisNav] = useState('');
  const [saveError, setSaveError] = useState('');
  const [confirmationNav, setConfirmationNav] = useState('');
  const [confirmShare, setConfirmShare] = useState('');
  const [confirmAmount, setConfirmAmount] = useState('');
  const [tradeNote, setTradeNote] = useState('');
  const tradeNoteRef = useRef(null);
  const [flowType, setFlowType] = useState('buy');
  const [flowAmount, setFlowAmount] = useState('');
  const [flowDate, setFlowDate] = useState(localDateTime);
  const [rows, setRows] = useState([]);
  const [hydrated, setHydrated] = useState(false);
  const storageKey = `board-calculator:${fundId}`;
  const fund = useMemo(() => funds.find((item) => item.code === fundId), [funds, fundId]);
  const { data: liveFund, isError: liveError } = useQuery({
    queryKey: qk.fundData(fundId, fund?.dataSource || 1),
    queryFn: () => fetchFundData(fundId, fund?.dataSource || 1),
    enabled: !embedded && Boolean(fundId),
    staleTime: 45000,
    refetchInterval: 60000,
    refetchOnWindowFocus: true
  });
  const marketFund = useMemo(() => {
    if (embedded || !liveFund) return fund;
    // 这次没拿到估值，就和首页一样沿用存下的那条；是不是今天的由 getStrategyQuote 判断
    const kept = hasNumber(inputValue(liveFund.gsz)) ? null : pick(fund, ['gsz', 'gszzl', 'gztime', 'noValuation']);
    return { ...fund, noValuation: false, ...liveFund, ...kept };
  }, [embedded, fund, liveFund]);
  const position = useMemo(() => resolvePosition(fundId, holdings, groupHoldings), [fundId, holdings, groupHoldings]);
  // 与卖出测算同一口径：合并全局和各分组账本；基金不在自选列表时用实时行情计算
  const holding = position;
  const boardFund = useMemo(() => ({ code: fundId, ...marketFund }), [fundId, marketFund]);
  const holdingProfit = marketFund && holding ? getHoldingProfit(boardFund, holding, null) : null;
  const { data: history = [], isError: historyError } = useQuery({
    queryKey: qk.fundHistory(fundId, '3m'),
    queryFn: () => fetchFundHistory(fundId, '3m'),
    enabled: Boolean(fundId),
    staleTime: 10 * 60 * 1000
  });
  const dailyChangeByDate = useMemo(() => {
    const changes = new Map();
    let previousNav = null;
    history
      .map((item) => ({
        date: item?.date,
        nav: Number(item?.unitNetValue ?? item?.value),
        reportedChange:
          item?.equityReturn === null || item?.equityReturn === '' || item?.equityReturn === undefined
            ? NaN
            : Number(item.equityReturn)
      }))
      .filter((item) => isString(item.date) && Number.isFinite(item.nav) && item.nav > 0)
      .sort((a, b) => a.date.localeCompare(b.date))
      .forEach((item) => {
        const change = Number.isFinite(item.reportedChange)
          ? item.reportedChange
          : Number.isFinite(previousNav) && previousNav > 0
            ? ((item.nav - previousNav) / previousNav) * 100
            : null;
        if (Number.isFinite(change)) changes.set(item.date, change);
        previousNav = item.nav;
      });
    return changes;
  }, [history]);
  const currentNav = getStrategyQuote(marketFund, history)?.nav;
  const manualAmountValue = hasNumber(amount) ? Number(amount) : NaN;
  const manualRateValue = hasNumber(rate) ? Number(rate) : NaN;
  const flowValue = Number(flowAmount);
  const rateFactor = Number.isFinite(manualRateValue) ? 1 + manualRateValue / 100 : NaN;
  const manualTotalValue =
    Number.isFinite(manualAmountValue) && rateFactor !== 0 ? manualAmountValue / rateFactor : NaN;
  const calculatedProfit = Number.isFinite(manualTotalValue) ? manualAmountValue - manualTotalValue : NaN;
  const manualProfitValue = hasNumber(profit) ? Number(profit) : calculatedProfit;
  const trackedHolding = calculateTrackedHolding({ amount, profit, rate, basisNav, currentNav });
  const principal = isNumber(holding?.cost) && isNumber(holding?.share) ? holding.cost * holding.share : NaN;
  const amountValue = Number.isFinite(holdingProfit?.amount)
    ? holdingProfit.amount
    : (trackedHolding?.amount ?? manualAmountValue);
  const profitValue = Number.isFinite(holdingProfit?.profitTotal)
    ? holdingProfit.profitTotal
    : (trackedHolding?.profit ?? manualProfitValue);
  const rateValue =
    Number.isFinite(holdingProfit?.profitTotal) && principal > 0
      ? (holdingProfit.profitTotal / principal) * 100
      : (trackedHolding?.rate ?? manualRateValue);
  const totalValue =
    Number.isFinite(holdingProfit?.amount) && Number.isFinite(principal)
      ? principal
      : (trackedHolding?.principal ?? manualTotalValue);
  const hasLiveHolding = Number.isFinite(holdingProfit?.amount);
  const profitTone = Number.isFinite(profitValue) ? (profitValue >= 0 ? styles.up : styles.down) : '';
  const rateTone = Number.isFinite(rateValue) ? (rateValue >= 0 ? styles.up : styles.down) : '';
  const rowSummaries = useMemo(() => summarizeRows(rows, dailyChangeByDate), [dailyChangeByDate, rows]);
  const manualShare = trackedHolding?.share;
  const manualCost = trackedHolding?.cost;
  // 和首页、基金详情同一条规则、同一份仓位
  const advice = useFundSignal(boardFund, { useEstimate: Boolean(sessionDate), typedShare: manualShare });
  const { view, params: rule } = advice;
  // 建议还没算出来（或历史太短）时，持仓和卖出测算也要有报价
  const latestQuote = useMemo(
    () => getStrategyQuote(boardFund, history, { preferEstimate: Boolean(sessionDate) }),
    [boardFund, history, sessionDate]
  );
  const quote = advice.quote || latestQuote;
  const { log: signalLog, saveDecision } = useSignalLog(fundId, {
    status: view?.tone,
    since: view && isTrendRule(rule) ? advice.signal.since || '' : null,
    quote,
    history
  });

  useEffect(() => {
    if (embedded) return;
    const refreshStoredData = () => {
      initFunds();
      initHoldings();
      initGroupHoldings();
      initTransactions();
      initFundDividends();
    };
    refreshStoredData();
    window.addEventListener('storage', refreshStoredData);
    window.addEventListener('focus', refreshStoredData);
    return () => {
      window.removeEventListener('storage', refreshStoredData);
      window.removeEventListener('focus', refreshStoredData);
    };
  }, [embedded, initFunds, initHoldings, initGroupHoldings, initTransactions, initFundDividends]);

  useEffect(() => {
    try {
      const saved = storageStore.getItem(storageKey, null);
      if (isObject(saved) && !isArray(saved)) {
        setAmount(inputValue(saved.amount));
        setProfit(inputValue(saved.profit));
        setRate(inputValue(saved.rate));
        setBasisNav(inputValue(saved.basisNav));
        if (isArray(saved.rows)) {
          setRows(
            saved.rows
              .filter(
                (row) =>
                  row &&
                  isObject(row) &&
                  isString(row.date) &&
                  (row.type === 'buy' || row.type === 'sell') &&
                  Number.isFinite(Number(row.amount))
              )
              .map((row) => ({ ...row, amount: Number(row.amount), dateKey: dateKeyFromRow(row) }))
          );
        }
      }
    } catch {}
    setHydrated(true);
  }, [storageKey]);

  useEffect(() => {
    if (!hydrated || hasNumber(basisNav) || !Number.isFinite(currentNav)) return;
    if (hasNumber(amount)) setBasisNav(String(currentNav));
  }, [hydrated, basisNav, amount, profit, rate, currentNav]);

  useEffect(() => {
    if (!hydrated || editing || !fund || holding) return;
    persistManualHolding(setHoldings, fundId, manualShare, manualCost);
  }, [hydrated, editing, fund, holding, setHoldings, fundId, manualShare, manualCost]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      storageStore.setItem(storageKey, JSON.stringify({ amount, profit, rate, basisNav, rows }));
      setSaveError('');
    } catch {
      setSaveError('浏览器存储写不进去，持仓和流水没有保存。');
    }
  }, [hydrated, amount, profit, rate, basisNav, rows, storageKey]);

  const updateManualValue = (setter, value) => {
    setter(value);
    if (Number.isFinite(currentNav)) setBasisNav(String(currentNav));
  };
  const addFlow = () => {
    if (!(flowValue > 0) || !flowDate) return;
    setRows((current) => [
      ...current,
      { date: displayDate(flowDate), dateKey: flowDate.slice(0, 10), type: flowType, amount: flowValue }
    ]);
    setFlowAmount('');
  };
  const dailyEstimate = quote?.estimated && hasNumber(inputValue(marketFund?.gszzl)) ? Number(marketFund.gszzl) : null;
  const kpis = [
    {
      key: 'amount',
      label: '持仓市值',
      value: formatMoney(amountValue),
      sub: Number.isFinite(totalValue)
        ? `本金 ${formatMoney(totalValue)}`
        : Number.isFinite(amountValue)
          ? '缺成本价，在首页补充后可算收益'
          : '点「录入持仓」填写'
    },
    {
      key: 'profit',
      label: '持有收益',
      value: formatMoney(profitValue),
      tone: profitTone,
      sub: Number.isFinite(rateValue) ? `收益率 ${formatRate(rateValue)}` : '--',
      subTone: rateTone
    }
  ];
  const [tab, setTab] = useState('action');
  const allHistoryQuery = useQuery({
    queryKey: qk.fundHistory(fundId, 'all'),
    queryFn: () => fetchFundHistory(fundId, 'all'),
    enabled: !embedded && Boolean(fundId),
    staleTime: 10 * 60 * 1000
  });
  const benchmarkQuery = useQuery({
    queryKey: ['benchmarkKlines', BENCHMARK_SECID, 2500],
    queryFn: () => fetchIndexKlines(BENCHMARK_SECID, 2500),
    enabled: !embedded,
    staleTime: 60 * 60 * 1000
  });
  const tradeRulesQuery = useQuery({
    queryKey: qk.fundTradeRules(fundId),
    queryFn: () => fetchFundTradeRules(fundId),
    enabled: !embedded && Boolean(fundId),
    staleTime: 24 * 60 * 60 * 1000
  });
  const profileQuery = useQuery({
    queryKey: ['boardFundProfile', fundId],
    queryFn: () => fetchFundPingzhongdata(fundId),
    enabled: !embedded && Boolean(fundId),
    staleTime: 60 * 60 * 1000
  });
  const fundSeries = useMemo(() => toAdjustedSeries(allHistoryQuery.data), [allHistoryQuery.data]);
  const benchSeries = useMemo(() => klinesToSeries(benchmarkQuery.data), [benchmarkQuery.data]);
  const byPeriod = useMemo(
    () =>
      Object.fromEntries(
        PERIODS.map(([key]) => {
          const slice = slicePeriod(fundSeries, key);
          return [key, slice ? computeMetrics(slice, benchSeries) : null];
        })
      ),
    [fundSeries, benchSeries]
  );
  const years = useMemo(() => calendarYearReturns(fundSeries, benchSeries), [fundSeries, benchSeries]);
  const worst = useMemo(() => worstWindows(fundSeries), [fundSeries]);
  const fundTransactions = transactions?.[fundId];
  const todayKey = localDateTime().slice(0, 10);
  const xirrValue = xirr(flowsFromTransactions(fundTransactions, amountValue, todayKey));
  const tiers = useMemo(() => parseRedemptionTiers(tradeRulesQuery.data?.redeemRows), [tradeRulesQuery.data]);
  const goAction = () => {
    setTab('action');
    requestAnimationFrame(() => {
      document.getElementById(`${fundId}-workbench`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.getElementById(`${fundId}-confirmed-nav`)?.focus({ preventScroll: true });
    });
  };
  const tradeSide = ['sell', 'buy'].includes(view?.tone) ? view.tone : null;
  const tradeBook = position && pickTradeBook(position);
  const canBook = Boolean(tradeSide && tradeBook);
  const bookName = tradeBook?.groupId ? '分组' : '全局';
  const confirmShareValue = Number(confirmShare);
  const confirmNavValue = Number(confirmationNav);
  const confirmAmountValue = hasNumber(confirmAmount)
    ? Number(confirmAmount)
    : confirmShareValue > 0 && confirmNavValue > 0
      ? confirmShareValue * confirmNavValue
      : NaN;
  const bookTrade = () => {
    const now = new Date();
    const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const trade = { type: tradeSide, share: confirmShareValue, amount: confirmAmountValue, date };
    const groupId = tradeBook.groupId;
    if (groupId) {
      setGroupHoldings((current) => ({
        ...current,
        [groupId]: { ...(current?.[groupId] || {}), [fundId]: applyTradeToBook(current?.[groupId]?.[fundId], trade) }
      }));
    } else {
      setHoldings((current) => ({ ...current, [fundId]: applyTradeToBook(current?.[fundId], trade) }));
    }
    setTransactions((current) => ({
      ...current,
      [fundId]: [
        {
          id: globalThis.crypto?.randomUUID?.() || `board-${now.getTime()}`,
          type: tradeSide,
          share: confirmShareValue,
          amount: confirmAmountValue,
          price: confirmNavValue,
          date,
          isAfter3pm: now.getHours() >= 15,
          isDca: false,
          timestamp: now.getTime(),
          ...(groupId ? { groupId } : {})
        },
        ...(current?.[fundId] || [])
      ]
    }));
    setRows((current) => [
      ...current,
      { date: displayDate(localDateTime()), dateKey: date, type: tradeSide, amount: confirmAmountValue }
    ]);
    if (tradeSide === 'sell') saveDecision(Math.min(1, confirmShareValue / Number(position.share)));
  };
  const confirmTrade = (event) => {
    event.preventDefault();
    bookTrade();
    setTradeNote(`已记入${bookName}持仓、交易记录和流水。`);
    tradeNoteRef.current?.focus(); // 做到位后表单会消失，焦点先挪到结果上
    setConfirmationNav('');
    setConfirmShare('');
    setConfirmAmount('');
  };
  const sourceText = quote
    ? quote.estimated
      ? `${quote.time.slice(5, 16)} 估值，正式净值到 ${marketFund?.jzrq || '--'}`
      : `${quote.date} 正式净值`
    : '等待净值';

  const tabs = [
    ['action', '操作', Boolean(tradeSide)],
    ['portfolio', '组合'],
    ['profile', '档案'],
    ['market', '市场'],
    ['ledger', '流水']
  ];
  const exportReport = () => {
    const replay = view ? simulate(advice.data, rule, { record: false }) : null;
    downloadReport({
      fundId,
      fundName: fund?.name || fundName,
      byPeriod,
      years,
      worst,
      xirrValue,
      replay: replay && {
        ...replay,
        rule: ruleName(rule),
        from: advice.data.dates[replay.start],
        to: advice.data.dates[replay.end]
      },
      rows: rowSummaries,
      transactions: fundTransactions,
      signalLog
    });
  };

  return (
    <div className={styles.advisor}>
      {embedded ? null : (
        <header className={styles.advisorHeader}>
          <div className={styles.advisorTitle}>
            <p className={styles.eyebrow}>
              {fundId} · {fund?.relatedSectorQuoteName || fund?.relatedSector || '跟踪指数待更新'}
            </p>
            <h2>{fund?.name || fundName}</h2>
          </div>
          <dl className={styles.advisorQuote}>
            <div>
              <dt>单位净值 {fund?.jzrq ? fund.jzrq.slice(5) : ''}</dt>
              <dd>{Number.isFinite(currentNav) ? currentNav.toFixed(4) : '待更新'}</dd>
            </div>
            <div>
              <dt>今日估算</dt>
              <dd className={Number.isFinite(dailyEstimate) ? (dailyEstimate >= 0 ? styles.up : styles.down) : ''}>
                {formatRate(dailyEstimate)}
              </dd>
            </div>
          </dl>
          <div className={styles.headerActions}>
            <button type="button" className={styles.segButton} onClick={exportReport}>
              导出 CSV
            </button>
            <button type="button" className={styles.segButton} onClick={() => window.print()}>
              打印报告
            </button>
          </div>
        </header>
      )}

      {historyError ? (
        <p className={styles.strategyNote} role="status">
          近 3 个月净值没拿到，流水和市场分析可能不完整。
        </p>
      ) : null}

      <Verdict result={advice}>
        {canBook ? (
          <button type="button" className={styles.primaryAction} onClick={goAction}>
            记录成交
          </button>
        ) : null}
      </Verdict>

      {saveError || (!embedded && liveError) ? (
        <p className={styles.strategyNote} role="alert">
          {saveError || '行情没刷新到，先用上一次的。'}
        </p>
      ) : null}

      {embedded ? null : (
        <div className={styles.kpiGrid}>
          {kpis.map((item) => (
            <div key={item.key} className={styles.kpi}>
              <span>{item.label}</span>
              <b className={item.tone}>{item.value}</b>
              <small className={item.subTone}>{item.sub}</small>
            </div>
          ))}
        </div>
      )}
      {!hasLiveHolding && !embedded ? (
        <div className={styles.holdingEdit}>
          {editing ? (
            <div className={styles.holdingForm}>
              {[
                ['金额', amount, setAmount, '持仓金额'],
                ['持有收益', profit, setProfit, '可留空自动计算'],
                ['收益率 %', rate, setRate, '例如 12.5']
              ].map(([label, value, setter, placeholder]) => (
                <label key={label}>
                  {label}
                  <input
                    className={styles.strategyInput}
                    type="number"
                    step="0.01"
                    value={value}
                    placeholder={placeholder}
                    onChange={(event) => updateManualValue(setter, event.target.value)}
                  />
                </label>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            className={styles.textButton}
            onClick={() => {
              if (editing && fund && !holding) persistManualHolding(setHoldings, fundId, manualShare, manualCost);
              setEditing((value) => !value);
            }}
          >
            {editing ? '完成录入' : Number.isFinite(amountValue) ? '修改持仓' : '录入持仓'}
          </button>
        </div>
      ) : null}

      {embedded ? null : (
        <PerformancePanel
          byPeriod={byPeriod}
          years={years}
          worst={worst}
          xirrValue={xirrValue}
          loading={allHistoryQuery.isPending}
          failed={allHistoryQuery.isError}
          benchmarkFailed={benchmarkQuery.isError}
        />
      )}

      {embedded ? null : (
        <section className={styles.advisorCard}>
          <h3 className={styles.srOnly}>规则和回测</h3>
          <BacktestLab fundId={fundId} />
        </section>
      )}

      <section id={`${fundId}-workbench`} className={styles.advisorCard} aria-label="工作台">
        <Tabs id={`${fundId}-workbench`} label="工作台" tabs={tabs} value={tab} onChange={setTab}>
          {tab === 'action' ? (
            <div className={styles.actionPane}>
              {canBook ? (
                <form className={styles.tradeForm} onSubmit={confirmTrade}>
                  <div className={styles.tradeFields}>
                    <label htmlFor={`${fundId}-confirmed-nav`}>
                      成交净值
                      <input
                        id={`${fundId}-confirmed-nav`}
                        className={styles.fieldInput}
                        type="number"
                        min="0.000001"
                        max="1000000"
                        step="any"
                        required
                        value={confirmationNav}
                        onChange={(event) => setConfirmationNav(event.target.value)}
                        placeholder="按确认单填写"
                      />
                    </label>
                    <label htmlFor={`${fundId}-confirmed-share`}>
                      成交份额
                      <input
                        id={`${fundId}-confirmed-share`}
                        className={styles.fieldInput}
                        type="number"
                        min="0.000001"
                        max={tradeSide === 'sell' ? Math.ceil(position.share * 100) / 100 : undefined}
                        step="any"
                        required
                        value={confirmShare}
                        onChange={(event) => setConfirmShare(event.target.value)}
                        placeholder={`建议 ${(view.value / quote.nav).toFixed(2)}`}
                      />
                    </label>
                    <label htmlFor={`${fundId}-confirmed-amount`}>
                      {tradeSide === 'buy' ? '买入金额（含费）' : '卖出金额'}
                      <input
                        id={`${fundId}-confirmed-amount`}
                        className={styles.fieldInput}
                        type="number"
                        min="0"
                        step="0.01"
                        value={confirmAmount}
                        onChange={(event) => setConfirmAmount(event.target.value)}
                        placeholder={
                          Number.isFinite(confirmAmountValue) ? confirmAmountValue.toFixed(2) : '份额 × 净值'
                        }
                      />
                    </label>
                  </div>
                  <div className={styles.tradeActions}>
                    <button className={styles.primaryAction} type="submit" disabled={Boolean(saveError)}>
                      记下这笔{tradeSide === 'buy' ? '买入' : '卖出'}
                    </button>
                    <span className={styles.riskMuted}>会同时改首页的{bookName}持仓和交易记录</span>
                  </div>
                </form>
              ) : null}
              <p ref={tradeNoteRef} className={styles.riskMuted} role="status" tabIndex={-1}>
                {tradeNote ||
                  (canBook || !position
                    ? ''
                    : tradeSide
                      ? '这只基金在多个账本里都有，请到首页对应的分组里记账。'
                      : '现在没有要记的买卖。')}
              </p>
              <DecisionCard
                key={view?.part ?? 'manual'}
                fundId={fundId}
                nav={quote?.nav}
                estimated={Boolean(quote?.estimated)}
                presetRatio={view?.part}
                onDecide={saveDecision}
              />
            </div>
          ) : null}

          {tab === 'market' ? (
            <MarketAnalysis
              fundId={fundId}
              fund={marketFund}
              history={history}
              quote={quote}
              isTradingDay={isTradingDay}
              sessionDate={sessionDate}
              active
            />
          ) : null}

          {tab === 'portfolio' ? (
            <PortfolioPanel
              fundId={fundId}
              funds={funds}
              holdings={holdings}
              groupHoldings={groupHoldings}
              currentSeries={fundSeries}
            />
          ) : null}

          {tab === 'profile' ? (
            <ProfilePanel
              profile={profileQuery.data}
              tiers={tiers}
              loading={profileQuery.isPending}
              failed={profileQuery.isError}
              onRetry={() => profileQuery.refetch()}
            />
          ) : null}

          {tab === 'ledger' ? (
            <div className={styles.actionPane}>
              <div className={styles.flowForm}>
                <label>
                  操作
                  <select
                    className={flowType === 'buy' ? styles.buy : styles.sell}
                    value={flowType}
                    onChange={(event) => setFlowType(event.target.value)}
                  >
                    <option value="buy">买入</option>
                    <option value="sell">卖出</option>
                  </select>
                </label>
                <label>
                  金额
                  <input
                    className={`${styles.flowAmount} ${flowType === 'buy' ? styles.buy : styles.sell}`}
                    type="number"
                    min="0"
                    step="0.01"
                    value={flowAmount}
                    onChange={(event) => setFlowAmount(event.target.value)}
                    placeholder="输入金额"
                  />
                </label>
                <label>
                  日期
                  <input
                    className={styles.flowDate}
                    type="datetime-local"
                    value={flowDate}
                    onChange={(event) => setFlowDate(event.target.value)}
                  />
                </label>
                <button type="button" className={styles.flowSubmit} onClick={addFlow}>
                  添加
                </button>
              </div>
              <div className={styles.tableScroll} role="region" aria-label="出入金流水，可横向滚动" tabIndex={0}>
                <table className={styles.miniTable}>
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>日涨跌幅</th>
                      <th>金额</th>
                      <th>累计</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rowSummaries.length ? (
                      rowSummaries.map((row, index) => (
                        <tr key={`${row.date}-${index}`}>
                          <td>{row.date}</td>
                          <td
                            className={
                              Number.isFinite(row.dailyChange) ? (row.dailyChange >= 0 ? styles.up : styles.down) : ''
                            }
                          >
                            {Number.isFinite(row.dailyChange) ? formatRate(row.dailyChange) : '待更新'}
                          </td>
                          <td className={row.type === 'buy' ? styles.buy : styles.sell}>
                            {row.type === 'buy' ? '+' : '−'}
                            {row.amount.toFixed(2)}
                          </td>
                          <td>{formatMoney(row.cumulative)}</td>
                          <td>
                            <button
                              type="button"
                              className={styles.flowDelete}
                              aria-label={`删除${row.type === 'buy' ? '买入' : '卖出'}记录 ${row.date}`}
                              title="删除记录"
                              onClick={() => setRows((current) => current.filter((_, rowIndex) => rowIndex !== index))}
                            >
                              <TrashIcon width="14" height="14" />
                            </button>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="5" className={styles.emptyCell}>
                          暂无流水
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className={styles.riskMuted}>上表是本页出入金流水，在「操作」里记的成交会自动加进来。</p>
              <h4 className={styles.paneTitle}>交易记录（与首页同步）</h4>
              <div className={styles.tableScroll} role="region" aria-label="交易记录，可横向滚动" tabIndex={0}>
                <table className={styles.miniTable}>
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>类型</th>
                      <th>份额</th>
                      <th>净值</th>
                      <th>金额</th>
                      <th>账本</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isArray(fundTransactions) && fundTransactions.length ? (
                      fundTransactions.map((tx) => (
                        <tr key={tx.id || tx.timestamp}>
                          <td>{String(tx.date || '').slice(0, 10)}</td>
                          <td className={tx.type === 'buy' ? styles.buy : styles.sell}>
                            {tx.type === 'buy' ? '买入' : '卖出'}
                            {tx.isHistoryOnly ? '（补录）' : ''}
                          </td>
                          <td>{Number.isFinite(Number(tx.share)) ? Number(tx.share).toFixed(2) : '--'}</td>
                          <td>{Number(tx.price) > 0 ? Number(tx.price).toFixed(4) : '--'}</td>
                          <td>{formatMoney(Number(tx.amount))}</td>
                          <td>{tx.groupId ? '分组' : '全局'}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="6" className={styles.emptyCell}>
                          首页暂无这只基金的交易记录
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <h4 className={styles.paneTitle}>提示和决定复盘 · 只保存在这台设备上</h4>
              <SignalReview log={signalLog} latestNav={quote?.nav} />
            </div>
          ) : null}
        </Tabs>
      </section>

      <p className={styles.advisorFootnote}>数据：{sourceText}。本页只提供参考，不自动交易，不构成投资建议。</p>
    </div>
  );
}
