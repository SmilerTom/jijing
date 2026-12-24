import lodash from 'lodash';

const { isString } = lodash;

const positive = (value) => value !== '' && value !== null && Number.isFinite(Number(value)) && Number(value) > 0;
const strategyDate = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / 86400000;

export function getStrategyQuote(fund, history = [], { preferEstimate = false, now = new Date() } = {}) {
  const quotes = history.map((item) => ({ date: item?.date, nav: Number(item?.unitNetValue ?? item?.value) }));
  quotes.push({ date: fund?.jzrq, nav: Number(fund?.dwjz) });
  const official =
    quotes
      .filter(
        (quote) =>
          isString(quote.date) &&
          /^\d{4}-\d{2}-\d{2}$/.test(quote.date) &&
          Number.isFinite(dayNumber(quote.date)) &&
          positive(quote.nav)
      )
      .sort((first, second) => first.date.localeCompare(second.date))
      .at(-1) || null;
  const time = fund?.gztime;
  if (
    !preferEstimate ||
    fund?.noValuation ||
    !positive(fund?.gsz) ||
    !isString(time) ||
    !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(time)
  )
    return official;
  const date = time.slice(0, 10);
  const instant = Date.parse(`${time.replace(' ', 'T')}+08:00`);
  if (
    date !== strategyDate(now) ||
    !Number.isFinite(instant) ||
    instant > now.getTime() ||
    (official && official.date >= date)
  )
    return official;
  return { date, nav: Number(fund.gsz), estimated: true, time };
}

export function calculateTrackedHolding({ amount, profit, rate, basisNav, currentNav } = {}) {
  const baseAmount = Number(amount);
  const baseProfit = Number(profit);
  const baseRate = Number(rate);
  const startingNav = Number(basisNav);
  const latestNav = Number(currentNav);
  const hasAmount = amount !== null && amount !== '' && Number.isFinite(baseAmount) && baseAmount >= 0;
  const hasRate = rate !== null && rate !== '' && Number.isFinite(baseRate) && baseRate > -100;
  const hasProfit = profit !== null && profit !== '' && Number.isFinite(baseProfit);
  if (!hasAmount || !(startingNav > 0) || !(latestNav > 0)) return null;

  const principal = hasRate ? baseAmount / (1 + baseRate / 100) : hasProfit ? baseAmount - baseProfit : baseAmount;
  if (!(principal > 0)) return null;

  const share = baseAmount / startingNav;
  const trackedAmount = baseAmount * (latestNav / startingNav);
  const trackedProfit = trackedAmount - principal;
  return {
    amount: trackedAmount,
    profit: trackedProfit,
    rate: (trackedProfit / principal) * 100,
    principal,
    share,
    cost: principal / share
  };
}
