'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQueries, useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Info, TriangleAlert } from 'lucide-react';
import {
  fetchFundAnnouncements,
  fetchFundHistory,
  fetchFundHoldings,
  fetchFundSecidsBatch,
  fetchFundTradeRules,
  fetchIndexFundFlow,
  fetchRelatedSectorsBatch
} from '@/app/api/fund';
import {
  buildLots,
  findFeeSaving,
  getSettlement,
  parseRedemptionTiers,
  resolvePosition
} from '@/app/board_calculator/decision.mjs';
import { attributeMove, buildExposure, classifyAnnouncement, outflowStreak } from '@/app/board_calculator/insights.mjs';
import { sectorKeyword, toNavSeries } from '@/app/board_calculator/risk.mjs';
import { useIsMobile } from '@/app/hooks/useIsMobile';
import * as qk from '@/app/lib/query-keys';
import { isTradingDay, loadHolidaysForYears } from '@/app/lib/tradingCalendar';
import { useModalStore } from '@/app/stores';
import { storageStore } from '@/app/stores/storageStore';
import { cn } from '@/lib/utils';
import MobileFundCardDrawer from './MobileFundCardDrawer';
import NewsReader from './NewsReader';
import { FundDetailDialog } from './PcFundTable';
import TodaySignals from './TodaySignals';
import styles from './DailyBrief.module.css';

const DAY_MS = 24 * 60 * 60 * 1000;
const isTrading = (date) => isTradingDay(dayjs(date));
const money = (value, digits = 0) =>
  `${value >= 0 ? '+' : '−'}¥${Math.abs(value).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const signed = (value, digits = 2) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(digits)}%`;
const percent = (value) => `${Math.round(value * 100)}%`;
const boardHref = (fund) =>
  `/board_calculator?fundCode=${encodeURIComponent(fund.code)}&fundName=${encodeURIComponent(fund.name)}`;

function Feed({ items, masked, onRead }) {
  return (
    <ul className={styles.feed}>
      {items.map((item) => (
        <FeedItem key={item.id} item={item} masked={masked} onRead={onRead} />
      ))}
    </ul>
  );
}

function FeedItem({ item, masked, onRead }) {
  const body = (
    <>
      <span className={styles.itemTitle}>{item.title}</span>
      <span className={styles.itemMeta}>
        {item.tag ? <span className={cn(styles.tag, styles[`tag_${item.level}`])}>{item.tag}</span> : null}
        {masked ? item.metaMasked || item.meta : item.meta}
      </span>
    </>
  );
  return (
    <li className={styles.item}>
      {item.external ? (
        <button type="button" onClick={() => onRead(item)}>
          {body}
        </button>
      ) : (
        <Link href={item.href}>{body}</Link>
      )}
    </li>
  );
}

function ExposureView({ exposure, driver, masked }) {
  return (
    <>
      {driver ? (
        <p className={styles.muted}>
          今日影响最大：{driver.fund.name} {masked ? '' : money(driver.profitToday)}
        </p>
      ) : null}
      <ul className={styles.bars}>
        {exposure.sectors.slice(0, 6).map((sector) => (
          <li key={sector.name}>
            <div className={styles.barHead}>
              <span>
                {sector.name} <span className={styles.muted}>{sector.funds.length} 只</span>
              </span>
              <span>{percent(sector.share)}</span>
            </div>
            <div className={styles.bar}>
              <i style={{ width: percent(sector.share) }} />
            </div>
          </li>
        ))}
      </ul>
      {exposure.overlaps.length ? (
        <>
          <p className={styles.subhead}>多只基金同时重仓</p>
          <ul className={styles.overlaps}>
            {exposure.overlaps.map((stock) => (
              <li key={stock.code || stock.name}>
                <span>
                  {stock.name} <span className={styles.muted}>{stock.funds.length} 只基金</span>
                </span>
                <span>{masked ? percent(stock.share) : `${percent(stock.share)} · ¥${Math.round(stock.value)}`}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className={styles.muted}>已披露的重仓股里，没有多只基金同时持有的股票。</p>
      )}
      <p className={styles.muted}>重仓股占组合 {percent(exposure.disclosedShare)}，来自定期报告，有滞后。</p>
    </>
  );
}

/**
 * 默认只显示当日总收益和今天要做什么，其余内容点按钮才展开。
 * 当日总收益合计全部账本，切换分组也不变；下面资产卡片里的只算当前分组。
 * rows 是当前列表的行数据：列表里有的基金才能从建议直接打开详情，保证详情里的持仓口径与列表一致。
 * sessionDate 为空表示今天还没开盘或休市，此时建议只按正式净值算。
 */
export default function DailyBrief({
  funds,
  holdings,
  groupHoldings,
  getHoldingProfit,
  sessionDate,
  masked = false,
  rows: listRows,
  getFundCardProps
}) {
  const isMobile = useIsMobile();
  const [now, setNow] = useState(() => new Date());
  const [readingNews, setReadingNews] = useState(null);
  const [detailCode, setDetailCode] = useState(null);
  const [openPanel, setOpenPanel] = useState(null);
  // 详情里点删除会叠一层确认框，取消时不能把详情一起关掉
  const confirmingDelete = useModalStore((s) => !!s.fundDeleteConfirm);
  const ignoreNextDrawerCloseRef = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const positions = useMemo(
    () => (funds || []).filter((fund) => resolvePosition(fund.code, holdings, groupHoldings)),
    [funds, holdings, groupHoldings]
  );
  const openableCodes = useMemo(() => new Set(listRows.map((row) => row.code)), [listRows]);
  const detailRow = listRows.find((row) => row.code === detailCode);
  const closeDetail = () => setDetailCode(null);
  const codes = positions.map((fund) => fund.code);
  const codesKey = codes.join(',');
  const year = now.getFullYear();
  useQuery({
    queryKey: ['tradingCalendarYears', year],
    queryFn: async () => {
      await loadHolidaysForYears([year, year + 1]);
      return true;
    },
    enabled: codes.length > 0,
    staleTime: DAY_MS
  });
  const historyQueries = useQueries({
    queries: positions.map((fund) => ({
      queryKey: qk.fundHistory(fund.code, '3m'),
      queryFn: () => fetchFundHistory(fund.code, '3m'),
      staleTime: 10 * 60 * 1000
    }))
  });
  const noticeQueries = useQueries({
    queries: positions.map((fund) => ({
      queryKey: qk.fundAnnouncements(fund.code),
      queryFn: () => fetchFundAnnouncements(fund.code),
      staleTime: 30 * 60 * 1000
    }))
  });
  const stockQueries = useQueries({
    queries: positions.map((fund) => ({
      queryKey: ['boardFundHoldings', fund.code],
      queryFn: () => fetchFundHoldings(fund.code),
      staleTime: 5 * 60 * 1000
    }))
  });
  const ruleQueries = useQueries({
    queries: positions.map((fund) => ({
      queryKey: qk.fundTradeRules(fund.code),
      queryFn: () => fetchFundTradeRules(fund.code),
      staleTime: DAY_MS
    }))
  });
  const sectorQuery = useQuery({
    queryKey: ['briefSectors', codesKey],
    queryFn: async () => {
      const labels = await fetchRelatedSectorsBatch(codes);
      const unique = [...new Set(Object.values(labels).filter(Boolean))];
      const secids = unique.length ? await fetchFundSecidsBatch(unique) : {};
      return { labels, secids };
    },
    enabled: codes.length > 0,
    staleTime: DAY_MS
  });
  const sectorIds = [...new Set(Object.values(sectorQuery.data?.secids || {}).filter(Boolean))];
  const flowQueries = useQueries({
    queries: sectorIds.map((secid) => ({
      queryKey: qk.indexFundFlow(secid),
      queryFn: () => fetchIndexFundFlow(secid),
      staleTime: 5 * 60 * 1000
    }))
  });

  if (!positions.length) return null;

  const today = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  const settlement = getSettlement({ now, isTrading });
  const sectorOf = (code) => sectorQuery.data?.labels?.[code] || '';
  const items = [];
  const rows = positions.map((fund, index) => {
    const position = resolvePosition(fund.code, holdings, groupHoldings);
    const bookProfits = position.books.map((book) => getHoldingProfit?.(fund, book.holding, book.groupId) || null);
    const amount = bookProfits.reduce((sum, profit) => sum + (Number.isFinite(profit?.amount) ? profit.amount : 0), 0);
    const todayBooks = bookProfits.filter((profit) => Number.isFinite(profit?.profitToday));
    const history = historyQueries[index].data || [];
    const notices = noticeQueries[index].data || [];
    const stockData = stockQueries[index].data;
    const rules = ruleQueries[index].data;
    const navs = toNavSeries(history);
    const estimated = Number(fund.gsz) > 0 && String(fund.gztime || '').startsWith(today) && fund.jzrq !== today;

    notices.forEach((notice) => {
      const { level, tag } = classifyAnnouncement(notice.title, notice.date, today);
      const age = dayjs(today).diff(dayjs(notice.date.slice(0, 10)), 'day');
      if (age > 30) return;
      items.push({
        id: `${fund.code}-${notice.id}`,
        level,
        tag,
        title: notice.title,
        meta: `${fund.name} · ${notice.date.slice(5, 10)}`,
        href: notice.url,
        external: true,
        url: notice.url,
        source: notice.source,
        date: notice.date
      });
    });

    const fundPct = estimated
      ? Number(fund.gszzl)
      : navs.length >= 2
        ? (navs.at(-1).nav / navs.at(-2).nav - 1) * 100
        : NaN;
    const comparable = estimated || fund.jzrq === today || !isTrading(today);
    const attribution = comparable
      ? attributeMove({ fundPct, stocks: stockData?.holdings || [], reportDate: stockData?.holdingsReportDate })
      : null;
    const leader = attribution?.top[0];
    if (leader && Math.abs(leader.contribution) >= 0.3) {
      items.push({
        id: `${fund.code}-stock-${leader.name}`,
        level: 'judge',
        tag: '重仓股',
        title: `${leader.name} ${signed(leader.change)}，约${leader.contribution >= 0 ? '拉动' : '拖累'} ${fund.name} ${Math.abs(leader.contribution).toFixed(2)}%`,
        meta: `占基金 ${leader.weight}%${attribution.reportDate ? `（截至 ${attribution.reportDate}）` : ''}`,
        href: boardHref(fund)
      });
    }

    const tiers = parseRedemptionTiers(rules?.redeemRows);
    const nav = Number(fund.gsz) > 0 && estimated ? Number(fund.gsz) : navs.at(-1)?.nav;
    if (tiers && nav > 0) {
      const { lots, unknownShare } = buildLots({
        transactions: storageStore.getItem('transactions', {})?.[fund.code],
        share: position.share,
        confirmDays: rules.buyConfirmDays ?? 1,
        isTrading,
        groupIds: position.groupIds
      });
      const feeSettlement = getSettlement({
        now,
        confirmDays: rules.confirmDays ?? 1,
        arrivalDays: rules.arrivalDays,
        isTrading
      });
      const saving = findFeeSaving({
        lots,
        unknownShare,
        tiers,
        share: position.share,
        nav,
        settlement: feeSettlement,
        confirmDays: rules.confirmDays ?? 1,
        isTrading
      });
      if (saving && dayjs(saving.tradeDate).diff(dayjs(today), 'day') <= 7) {
        items.push({
          id: `${fund.code}-fee`,
          level: 'judge',
          tag: '费率',
          title: `${fund.name}：${saving.tradeDate.slice(5)} 起全部卖出的赎回费会降低`,
          meta: `预计少 ¥${saving.saving.toFixed(2)}`,
          metaMasked: '可少付部分赎回费',
          href: boardHref(fund)
        });
      }
    }

    return {
      fund,
      amount,
      profitToday: todayBooks.length ? todayBooks.reduce((sum, profit) => sum + profit.profitToday, 0) : null,
      baseToday: todayBooks.reduce((sum, profit) => sum + profit.baseToday, 0),
      sector: sectorKeyword(sectorOf(fund.code)),
      stocks: stockData?.holdings || []
    };
  });

  sectorIds.forEach((secid, index) => {
    const streak = outflowStreak(flowQueries[index]?.data || []);
    if (streak.days < 3) return;
    const label = Object.entries(sectorQuery.data?.secids || {}).find(([, value]) => value === secid)?.[0] || '';
    const affected = rows.filter((row) => sectorOf(row.fund.code) === label);
    if (!affected.length) return;
    items.push({
      id: `flow-${secid}`,
      level: 'judge',
      tag: '资金',
      title: `${sectorKeyword(label)}主力资金连续 ${streak.days >= (flowQueries[index]?.data || []).length ? `${streak.days} 日以上` : `${streak.days} 日`}净流出，累计 ${Math.abs(streak.total / 1e8).toFixed(1)} 亿`,
      meta: `影响你 ${affected.length} 只基金`,
      href: boardHref(affected[0].fund)
    });
  });

  const profits = rows.filter((row) => row.profitToday !== null);
  const totalToday = Math.round(profits.reduce((sum, row) => sum + row.profitToday, 0) * 100) / 100;
  const baseToday = profits.reduce((sum, row) => sum + row.baseToday, 0);
  const driver = [...profits]
    .filter((row) => Math.sign(row.profitToday) === Math.sign(totalToday) && row.profitToday !== 0)
    .sort((a, b) => Math.abs(b.profitToday) - Math.abs(a.profitToday))[0];
  const exposure = buildExposure(
    rows.map((row) => ({ name: row.fund.name, value: row.amount, sector: row.sector, stocks: row.stocks }))
  );
  const actionItems = items.filter((item) => item.level === 'action');
  const judgeItems = items
    .filter((item) => item.level === 'judge')
    .sort((a, b) => Boolean(a.date) - Boolean(b.date) || String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 6);
  const generalItems = items.filter((item) => item.level === 'general').slice(0, 5);
  const loading = noticeQueries.some((query) => query.isPending) || historyQueries.some((query) => query.isPending);
  const failed = noticeQueries.filter((query) => query.isError).length;
  const panels = [
    judgeItems.length && {
      id: 'judge',
      label: '影响判断',
      count: judgeItems.length,
      body: <Feed items={judgeItems} masked={masked} onRead={setReadingNews} />
    },
    generalItems.length && {
      id: 'notice',
      label: '公告',
      count: generalItems.length,
      body: <Feed items={generalItems} masked={masked} onRead={setReadingNews} />
    },
    exposure && {
      id: 'exposure',
      label: '组合穿透',
      body: <ExposureView exposure={exposure} driver={driver} masked={masked} />
    },
    {
      id: 'help',
      label: '说明',
      Icon: Info,
      body: (
        <ul className={styles.help}>
          <li>
            默认规则「跟趋势」：净值跌破 200 日均线 3% 减一半，涨回上方 3% 再买回。跌得异常急时先不减，等弹回 10 日线。
          </li>
          <li>每只基金可以在详情的「回测」里换规则，也能看到各规则过去的表现。</li>
          <li>金额按你的持仓换算，第一次看到时的份额当作满仓。已提交、等确认的买卖会算进去。</li>
          <li>公告按标题分级，重仓股影响是估算。</li>
          <li>买卖由你决定，这里不构成投资建议。</li>
        </ul>
      )
    }
  ].filter(Boolean);
  const panel = panels.find((item) => item.id === openPanel);

  return (
    <section className={cn('glass', styles.brief)} aria-labelledby="daily-brief-title">
      <p className={styles.total}>
        当日总收益
        {profits.length === 0 ? (
          <b>—</b>
        ) : masked ? (
          <b>******</b>
        ) : (
          <span className={totalToday > 0 ? 'up' : totalToday < 0 ? 'down' : ''}>
            <b>{totalToday === 0 ? '¥0.00' : money(totalToday, 2)}</b>
            {baseToday > 0 && totalToday !== 0 ? signed((totalToday / baseToday) * 100) : null}
          </span>
        )}
      </p>
      <TodaySignals
        funds={positions}
        useEstimate={Boolean(sessionDate)}
        masked={masked}
        basis={sessionDate ? '' : isTrading(today) ? '未开盘，按上个净值算' : '休市，按最新净值算'}
        beforeCutoff={settlement.beforeCutoff}
        openableCodes={openableCodes}
        onOpenFund={setDetailCode}
      />
      {actionItems.length ? (
        <div className={styles.alert}>
          <h3>
            <TriangleAlert size={14} aria-hidden="true" /> {actionItems.length} 件需要关注
          </h3>
          <Feed items={actionItems} masked={masked} onRead={setReadingNews} />
        </div>
      ) : null}
      <div className={styles.more}>
        {panels.map(({ id, label, count, Icon }) => (
          <button
            key={id}
            type="button"
            aria-expanded={panel?.id === id}
            aria-controls="daily-brief-panel"
            aria-label={Icon ? label : undefined}
            title={Icon ? label : undefined}
            onClick={() => setOpenPanel(panel?.id === id ? null : id)}
          >
            {Icon ? <Icon size={15} aria-hidden="true" /> : label}
            {count ? <b>{count}</b> : null}
          </button>
        ))}
        {loading || failed ? (
          <span className={styles.muted}>{loading ? '公告加载中…' : `${failed} 只的公告没拿到`}</span>
        ) : null}
      </div>
      <div id="daily-brief-panel" className={styles.panel} hidden={!panel}>
        {panel?.body}
      </div>
      <NewsReader item={readingNews} onClose={() => setReadingNews(null)} />
      {detailRow ? (
        isMobile ? (
          <MobileFundCardDrawer
            open
            onOpenChange={(open) => !open && closeDetail()}
            blockDrawerClose={confirmingDelete}
            ignoreNextDrawerCloseRef={ignoreNextDrawerCloseRef}
            cardSheetRow={detailRow}
            getFundCardProps={getFundCardProps}
          />
        ) : (
          <FundDetailDialog
            blockDialogClose={confirmingDelete}
            cardDialogRow={detailRow}
            getFundCardProps={getFundCardProps}
            setCardDialogRow={closeDetail}
          />
        )
      ) : null}
    </section>
  );
}
