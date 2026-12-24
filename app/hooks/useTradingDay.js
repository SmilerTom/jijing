import { useState, useEffect } from 'react';
import { nowInTz } from '../lib/fundHelpers';
import { hasMarketOpened, isMarketOpen } from '../lib/fundValuation.mjs';
import { isTradingDay as isDateTradingDay, loadHolidaysForYear } from '../lib/tradingCalendar';

/**
 * 检测当前是否为 A 股交易日
 * - 周末直接判定为非交易日
 * - 工作日通过交易日历判断节假日，避免开盘后指数报价延迟造成误判
 * - 每 30 分钟自动重新检查一次
 * @returns {{ isTradingDay: boolean, isMarketOpenNow: boolean, sessionDate: string }}
 *   sessionDate：今天开盘后为当天日期 YYYY-MM-DD；开盘前和休市日为空字符串
 */
export function useTradingDay() {
  const [isTradingDay, setIsTradingDay] = useState(true); // 默认为交易日，通过接口校正
  const [isMarketOpenNow, setIsMarketOpenNow] = useState(() => {
    const now = nowInTz();
    return isMarketOpen({ isTradingDay: true, currentMinutes: now.hour() * 60 + now.minute() });
  });

  const [sessionDate, setSessionDate] = useState('');

  const checkTradingDay = async () => {
    const now = nowInTz();
    const isWeekend = now.day() === 0 || now.day() === 6;

    // 周末直接判定为非交易日
    if (isWeekend) {
      setIsTradingDay(false);
      return;
    }

    await loadHolidaysForYear(now.year());
    setIsTradingDay(isDateTradingDay(now));
  };

  useEffect(() => {
    checkTradingDay();
    // 每30分钟检查一次
    const timer = setInterval(checkTradingDay, 60000 * 30);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const updateSession = () => {
      const now = nowInTz();
      const currentMinutes = now.hour() * 60 + now.minute();
      setIsMarketOpenNow(isMarketOpen({ isTradingDay, currentMinutes }));
      // 直接查日历：电脑睡眠醒来后，isTradingDay 最多要等半小时才更新
      const opened = hasMarketOpened({ isTradingDay: isDateTradingDay(now), currentMinutes });
      setSessionDate(opened ? now.format('YYYY-MM-DD') : '');
    };
    updateSession();
    const timer = setInterval(updateSession, 30000);
    return () => clearInterval(timer);
  }, [isTradingDay]);

  return { isTradingDay, isMarketOpenNow, sessionDate };
}
