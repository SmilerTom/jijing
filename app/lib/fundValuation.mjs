import lodash from 'lodash';

const { isArray } = lodash;

export const hasFundEstimate = (fund) =>
  (fund?.gsz != null && fund.gsz !== '' && Number.isFinite(Number(fund.gsz))) ||
  (fund?.gszzl != null && fund.gszzl !== '' && Number.isFinite(Number(fund.gszzl)));

export const shouldShowTradingSessionData = ({ dataDate, todayStr, isTradingDay, currentMinutes }) => {
  if (!dataDate) return false;
  if (!isMarketOpen({ isTradingDay, currentMinutes })) return true;
  return String(dataDate).startsWith(todayStr);
};

/** 当天已经开过盘（午休、收盘后也算）；开盘前和休市日为 false */
export const hasMarketOpened = ({ isTradingDay, currentMinutes }) =>
  Boolean(isTradingDay) && currentMinutes >= 9 * 60 + 30;

/**
 * 当天的净值和昨日净值，当日收益和收益率都从这里算。当天净值已公布用净值，否则用当天估值。
 * @param {string} sessionDate - 今天的日期；没开盘或休市时为空
 * @returns {{ nav: number, prevNav: number } | null} 没开盘、休市或还没有当天数据时为 null
 */
export const getTodayQuote = (fund, sessionDate) => {
  if (!sessionDate) return null;
  const before = (value, rate) => value / (1 + (Number(rate) || 0) / 100);
  const nav = Number(fund.dwjz);
  if (nav > 0 && fund.jzrq === sessionDate) {
    const lastNav = Number(fund.lastNav);
    return { nav, prevNav: lastNav > 0 ? lastNav : before(nav, fund.zzl ?? fund.gszzl) };
  }
  const estimate = Number(fund.gsz);
  if (estimate > 0 && !fund.noValuation && String(fund.gztime || '').startsWith(sessionDate)) {
    return { nav: estimate, prevNav: before(estimate, fund.gszzl) };
  }
  return null;
};

export const isMarketOpen = ({ isTradingDay, currentMinutes }) =>
  Boolean(isTradingDay) &&
  ((currentMinutes >= 9 * 60 + 30 && currentMinutes <= 11 * 60 + 30) ||
    (currentMinutes >= 13 * 60 && currentMinutes <= 15 * 60));

export const shouldAutoRefresh = ({ isTradingDay, currentMinutes, refreshOutsideTradingHours }) =>
  isMarketOpen({ isTradingDay, currentMinutes }) || refreshOutsideTradingHours === true;

export const trimValuationSeriesAtClose = (series) =>
  isArray(series)
    ? series.filter((point) => {
        const time = String(point?.time || '').slice(0, 5);
        return !/^\d{2}:\d{2}$/.test(time) || time <= '15:00';
      })
    : [];
