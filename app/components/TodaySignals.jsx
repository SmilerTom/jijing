'use client';

import { useCallback, useEffect, useState } from 'react';
import { min, sortBy } from 'lodash';
import { useFundSignal } from '@/app/board_calculator/useFundSignal';
import { PositionBar, TradeAction } from './FundVerdict';
import styles from './TradeAdvice.module.css';

const isMove = (result) => result?.status === 'ready' && result.view.tone !== 'calm';
/** 离最近的买卖线还有百分之几；没有线的排最后 */
const distance = (result) => min(result?.view?.next.map((item) => Math.abs(item.gap))) ?? Infinity;

/** 每只基金一个，算好后交给列表排序；自己不显示内容 */
function FundSignalProbe({ fund, useEstimate, onResult }) {
  const result = useFundSignal(fund, { useEstimate });
  useEffect(() => onResult(fund.code, result), [fund.code, result, onResult]);
  return null;
}

/** 今天不用动的基金只占一行：现在怎样、离变化还有多远 */
function QuietState({ result }) {
  if (!result || result.status === 'loading') return '计算中…';
  if (result.status === 'short') return `历史不足 ${result.need} 天，先不给建议`;
  const { view } = result;
  const [next] = sortBy(view.next, (item) => Math.abs(item.gap));
  return (
    <>
      <b>{view.label}</b>
      {next ? (
        <span>
          再{next.gap < 0 ? '跌' : '涨'} {Math.abs(next.gap).toFixed(1)}% {next.then}
        </span>
      ) : null}
    </>
  );
}

function FundRow({ fund, result, masked, onOpen }) {
  const Tag = onOpen ? 'button' : 'div';
  const props = onOpen ? { type: 'button', onClick: onOpen } : {};
  if (result?.status === 'error') {
    return (
      <div className={styles.quiet}>
        <span className={styles.name}>{fund.name}</span>
        <span className={styles.state}>
          净值没拿到
          <button type="button" className={styles.textButton} onClick={() => result.retry()}>
            重试
          </button>
        </span>
      </div>
    );
  }
  if (!isMove(result)) {
    return (
      <Tag className={styles.quiet} {...props}>
        <span className={styles.name}>{fund.name}</span>
        <span className={styles.state}>
          <QuietState result={result} />
        </span>
      </Tag>
    );
  }
  const { view } = result;
  return (
    <Tag className={styles.row} {...props}>
      <span className={styles.name}>{fund.name}</span>
      <TradeAction view={view} masked={masked} />
      {view.bar ? (
        <PositionBar {...view.bar} tone={view.tone} />
      ) : (
        <span className={styles.position}>{masked ? '' : view.ratio}</span>
      )}
      <span className={styles.reason}>{view.reason}</span>
    </Tag>
  );
}

/**
 * 今日简报的主体：标题直接说今天要做什么，下面每只持仓基金一行，要动的排前面。
 *
 * @param {string} props.basis - 不是按今天的数据算时说明按什么算，否则为空
 * @param {boolean} props.beforeCutoff - 现在提交还能按今天的净值成交
 * @param {Set<string>} props.openableCodes - 当前列表里有、可以直接打开详情的基金代码
 */
export default function TodaySignals({
  funds,
  useEstimate,
  masked = false,
  basis,
  beforeCutoff,
  openableCodes,
  onOpenFund
}) {
  const [results, setResults] = useState({});
  const [expanded, setExpanded] = useState(false);
  const onResult = useCallback(
    (code, result) => setResults((current) => (current[code] === result ? current : { ...current, [code]: result })),
    []
  );
  const all = funds.map((fund) => ({ fund, result: results[fund.code] }));
  const moves = sortBy(
    all.filter((row) => isMove(row.result)),
    (row) => -row.result.view.value
  );
  const rows = [
    ...moves,
    ...sortBy(
      all.filter((row) => !isMove(row.result)),
      (row) => distance(row.result)
    )
  ];
  const count = (tone) => moves.filter((row) => row.result.view.tone === tone).length;
  const pending = all.filter((row) => !row.result || row.result.status === 'loading').length;
  const todo = [
    ['卖出', count('sell')],
    ['买入', count('buy')]
  ]
    .filter(([, n]) => n)
    .map(([label, n]) => `${label} ${n} 只`)
    .join('、');
  const headline = todo
    ? `建议${beforeCutoff ? '今天' : '下个交易日'}${todo}`
    : pending
      ? '正在算要不要动…'
      : all.some((row) => row.result?.status === 'ready')
        ? '现在不用操作'
        : '暂时给不出建议';
  const note = pending
    ? `已算好 ${all.length - pending}/${all.length} 只`
    : [basis, todo && beforeCutoff ? '15:00 前提交' : '', '仅供参考'].filter(Boolean).join(' · ');
  const limit = Math.max(3, Math.min(5, moves.length));
  const hidden = rows.length - limit;

  return (
    <div>
      {funds.map((fund) => (
        <FundSignalProbe key={fund.code} fund={fund} useEstimate={useEstimate} onResult={onResult} />
      ))}
      <div className={styles.head}>
        <h2 id="daily-brief-title">
          <span role="status">{headline}</span>
        </h2>
        <span className={styles.meta}>{note}</span>
      </div>
      <ul className={styles.list}>
        {(expanded ? rows : rows.slice(0, limit)).map(({ fund, result }) => (
          <li key={fund.code}>
            <FundRow
              fund={fund}
              result={result}
              masked={masked}
              onOpen={openableCodes.has(fund.code) ? () => onOpenFund(fund.code) : null}
            />
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <button
          type="button"
          className={styles.textButton}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起' : `其余 ${hidden} 只`}
        </button>
      ) : null}
    </div>
  );
}
