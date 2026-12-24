'use client';

import { useEffect, useMemo } from 'react';
import { isEqual } from 'lodash';
import { normalizeSignalLog, recordDecision, recordSignal, settleSignals, signalLogKey } from './insights.mjs';
import { toNavSeries } from './risk.mjs';
import { useStoredValue } from './useFundSignal';

/** 驾驶舱记下给过的买卖提示和用户的决定，之后对比走势；只存在这台设备上 */
export function useSignalLog(code, { status, since, quote, history }) {
  const [saved, save] = useStoredValue(signalLogKey(code));
  const log = useMemo(() => normalizeSignalLog(saved), [saved]);
  useEffect(() => {
    const next = settleSignals(recordSignal(log, { status, since, ...quote }), toNavSeries(history));
    if (!isEqual(next, log)) save(next);
  }, [log, status, since, quote, history, save]);

  /** 存不下来时返回 false */
  const saveDecision = (ratio) =>
    Boolean(quote) &&
    save(recordDecision(log, { ratio, status, date: quote.date, nav: quote.nav, at: new Date().toISOString() }));
  return { log, saveDecision };
}
