import { useCallback, useRef } from 'react';
import { isArray, isNumber } from 'lodash';
import { useStorageStore } from '../stores';
import { formatDate } from '../lib/fundHelpers';
import { getTodayQuote } from '../lib/fundValuation.mjs';

/**
 * 基金持仓与当日/累计收益计算逻辑自定义 Hook
 * @param {object} deps
 * @param {string | null} deps.activeGroupId - 当前活跃分组 ID
 * @param {string} [deps.sessionDate] - 今天的日期；没开盘（含休市日）为空，此时没有当日收益
 */
export function useHoldingProfit({ activeGroupId, sessionDate } = {}) {
  const todayStr = formatDate();
  const cacheRef = useRef(new Map());

  const getHoldingProfit = useCallback(
    (fund, holding, scopeGroupIdOverride) => {
      if (!holding || !isNumber(holding.share)) return null;

      const txScope = scopeGroupIdOverride !== undefined ? scopeGroupIdOverride : activeGroupId;

      const todayQuote = getTodayQuote(fund, sessionDate);
      const canCalcTodayProfit = todayQuote !== null;

      // 分红与基本份额相关的计算缓存
      const currentStore = useStorageStore.getState();
      const cachedDivs = currentStore.fundDividends?.[fund.code]?.list;
      const txs = currentStore.transactions?.[fund.code] || [];

      const cacheKey = `${fund.code}_${txScope}`;
      const cached = cacheRef.current.get(cacheKey);
      const isCacheValid =
        cached &&
        cached.txsRef === txs &&
        cached.cachedDivsRef === cachedDivs &&
        cached.share === holding.share &&
        cached.firstPurchaseDate === holding.firstPurchaseDate &&
        cached.dividendMethod === holding.dividendMethod &&
        cached.txScope === txScope &&
        cached.todayStr === todayStr &&
        cached.canCalcTodayProfit === canCalcTodayProfit;

      let extraShares = 0;
      let dividendCash = 0;
      let shareForTodayProfit = holding.share;

      if (isCacheValid) {
        extraShares = cached.extraShares;
        dividendCash = cached.dividendCash;
        shareForTodayProfit = cached.shareForTodayProfit;
      } else {
        const matchesScope = (tx) => {
          const gid = tx.groupId || null;
          if (txScope !== undefined) return txScope ? gid === txScope : !gid;
          return activeGroupId ? gid === activeGroupId : !gid;
        };
        const scopedTxs = [];
        for (const tx of txs) {
          if (tx && matchesScope(tx)) scopedTxs.push(tx);
        }

        // 1. 计算分红逻辑
        if (cachedDivs && isArray(cachedDivs)) {
          let earliestDate = holding.firstPurchaseDate;
          if (!earliestDate) {
            for (const tx of scopedTxs) {
              if (tx.type !== 'buy' || !tx.date) continue;
              if (!earliestDate || tx.date < earliestDate) earliestDate = tx.date;
            }
          }

          if (earliestDate) {
            const getShareAtDate = (date) => {
              let s = 0;
              let hasTx = false;
              for (const tx of scopedTxs) {
                if (tx.isHistoryOnly) continue;
                if (tx.date <= date) {
                  hasTx = true;
                  if (tx.type === 'buy') s += Number(tx.share) || 0;
                  if (tx.type === 'sell') s -= Number(tx.share) || 0;
                }
              }
              if (hasTx) return Math.max(0, s);
              if (date >= earliestDate) return holding.share;
              return 0;
            };

            const sortedDivs = [...cachedDivs].sort((a, b) => a.date.localeCompare(b.date));
            for (const div of sortedDivs) {
              if (div.date < earliestDate) continue;
              if (div.date > todayStr) continue;
              const baseShare = getShareAtDate(div.date);
              if (baseShare > 0) {
                const actualShare = baseShare + extraShares;
                if (!holding.dividendMethod || holding.dividendMethod === 'reinvest') {
                  if (div.nav > 0) {
                    extraShares += (actualShare * div.dividend) / div.nav;
                  }
                } else {
                  dividendCash += actualShare * div.dividend;
                }
              }
            }
          }
        }

        // 2. 计算有效份额及当日收益口径份额
        let effectiveShare = holding.share;
        if (!holding.dividendMethod || holding.dividendMethod === 'reinvest') {
          effectiveShare += extraShares;
        }

        shareForTodayProfit = effectiveShare;

        if (canCalcTodayProfit) {
          let buyToday = 0;
          let sellToday = 0;
          for (const tx of scopedTxs) {
            if (!tx || !tx.date || tx.date < todayStr) continue;
            if (tx.isHistoryOnly) continue;
            const s = Number(tx.share);
            if (!Number.isFinite(s) || s <= 0) continue;
            if (tx.type === 'buy') buyToday += s;
            else if (tx.type === 'sell') sellToday += s;
          }
          shareForTodayProfit = Math.max(0, effectiveShare - buyToday + sellToday);
        }

        // 写入缓存
        cacheRef.current.set(cacheKey, {
          txsRef: txs,
          cachedDivsRef: cachedDivs,
          share: holding.share,
          firstPurchaseDate: holding.firstPurchaseDate,
          dividendMethod: holding.dividendMethod,
          txScope,
          todayStr,
          canCalcTodayProfit,
          extraShares,
          dividendCash,
          shareForTodayProfit
        });
      }

      let effectiveShare = holding.share;
      if (!holding.dividendMethod || holding.dividendMethod === 'reinvest') {
        effectiveShare += extraShares;
      }

      // 持仓金额用最近公布的净值，没有净值时才退回估值
      const exactNav = Number(fund.dwjz) || Number(fund.gsz);
      if (!exactNav) return null;

      // 当日收益率的分母是昨日市值，所以等于当天涨跌幅，与持仓成本无关
      const baseToday = todayQuote ? shareForTodayProfit * todayQuote.prevNav : 0;
      const profitToday = todayQuote ? shareForTodayProfit * todayQuote.nav - baseToday : null;

      const amount = effectiveShare * exactNav;

      // 总收益 = (确权净值 * 当前有效份额) - 成本总额 + 现金分红
      const profitTotal = isNumber(holding.cost)
        ? exactNav * effectiveShare - holding.cost * holding.share + dividendCash
        : null;

      return {
        amount,
        nav: exactNav,
        profitToday,
        profitTotal,
        baseToday
      };
    },
    [todayStr, activeGroupId, sessionDate]
  );

  return { getHoldingProfit };
}
