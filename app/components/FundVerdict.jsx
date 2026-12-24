'use client';

import { ruleName, tenthsText } from '@/app/board_calculator/backtestSignal.mjs';
import { useFundSignal } from '@/app/board_calculator/useFundSignal';
import styles from './TradeAdvice.module.css';

const money = (value) => `¥${Math.round(value).toLocaleString('zh-CN')}`;

/** 动作和金额；金额隐藏或没有持仓时改说占持仓多少 */
export function TradeAction({ as: Tag = 'span', view, masked }) {
  return (
    <Tag className={styles.action} data-tone={view.tone}>
      {view.tone === 'calm' ? view.label : <span className={styles.pill}>{view.label}</span>}
      {view.tone === 'calm' ? null : <span>{masked || !(view.value > 0) ? view.ratio : money(view.value)}</span>}
    </Tag>
  );
}

/** 十格仓位：现在拿几成，按建议做完剩几成 */
export function PositionBar({ now, target, tone }) {
  const [from, to] = [now, target].map((value) => Math.min(10, Math.round(value * 10)));
  const part = (i) => (i < Math.min(from, to) ? 'keep' : i < from ? 'sell' : i < to ? 'buy' : 'empty');
  const moving = tone !== 'calm' && from !== to;
  return (
    <span className={styles.position}>
      <span className={styles.bar} data-tone={tone} aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <i key={i} data-part={moving ? part(i) : i < from ? 'keep' : 'empty'} />
        ))}
      </span>
      {moving ? `${tenthsText(now)} → ${tenthsText(target)}` : tenthsText(now)}
    </span>
  );
}

/** 今天的建议：做什么、为什么、净值到多少会变。children 放在右下角，驾驶舱用来放记账按钮 */
export function Verdict({ result, masked = false, children }) {
  if (result.status !== 'ready') {
    return (
      <section className={styles.verdict} data-tone="calm" aria-label="今日建议">
        <p className={styles.reason} role="status">
          {result.status === 'loading'
            ? '正在算今天的建议…'
            : result.status === 'error'
              ? '净值历史没拿到，算不出建议。'
              : `净值历史不足 ${result.need} 个交易日，先不给建议。`}{' '}
          {result.status === 'error' ? (
            <button type="button" className={styles.textButton} onClick={() => result.retry()}>
              重试
            </button>
          ) : null}
        </p>
      </section>
    );
  }
  const { view, quote, params, share, setFull } = result;
  // 第一次见到的份额会当成满仓，用户可能早就减过，或者不打算买回
  const fix =
    view.tone === 'sell' && view.bar?.target > 0
      ? { label: '我已经减过了', full: share / view.bar.target }
      : view.tone === 'buy' && view.bar
        ? { label: '不买回，现在就算满仓', full: share }
        : null;
  return (
    <section className={styles.verdict} data-tone={view.tone} aria-label="今日建议">
      <div className={styles.columns}>
        <div className={styles.why}>
          <TradeAction as="p" view={view} masked={masked} />
          <p className={styles.reason}>{view.reason}</p>
        </div>
        {view.bar || view.next.length ? (
          <div className={styles.side}>
            {view.bar ? <PositionBar {...view.bar} tone={view.tone} /> : null}
            {view.next.length ? (
              <ul className={styles.next}>
                {view.next.map((item) => (
                  <li key={item.then}>
                    {item.gap < 0 ? '跌到' : '涨到'} <b>{item.price.toFixed(4)}</b>（{item.gap < 0 ? '−' : '+'}
                    {Math.abs(item.gap).toFixed(1)}%）{item.then}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className={styles.foot}>
        <span className={styles.meta}>
          {ruleName(params)} · {quote.estimated ? `${quote.time.slice(5, 16)} 估值` : `${quote.date.slice(5)} 净值`} ·
          仅供参考
        </span>
        <span className={styles.tools}>
          {fix ? (
            <button type="button" className={styles.textButton} onClick={() => setFull(fix.full)}>
              {fix.label}
            </button>
          ) : null}
          {children}
        </span>
      </div>
    </section>
  );
}

/** 基金详情最上面的建议 */
export default function FundVerdict({ fund, sessionDate, masked }) {
  return <Verdict result={useFundSignal(fund, { useEstimate: Boolean(sessionDate) })} masked={masked} />;
}
