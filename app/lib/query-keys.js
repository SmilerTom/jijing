/** @param {string} normalizedUrl */
export const eastmoneyScript = (normalizedUrl) => ['eastmoneyScript', normalizedUrl];

/** @param {string} fundCode */
export const fundHoldingsArchives = (fundCode) => ['fundHoldingsArchives', String(fundCode).trim()];

/** @param {string} fundCode @param {string} [quoteKey] */
export const fundHoldingsQuotes = (fundCode, quoteKey = '') => [
  'fundHoldingsQuotes',
  String(fundCode).trim(),
  String(quoteKey)
];

export const marketIndices = () => ['marketIndices'];
export const fundRanking = (sc) => ['fundRanking', sc];
export const todayEstimate = (date, codes) => ['todayEstimate', date, codes];
export const shanghaiIndexDate = () => ['shanghaiIndexDate'];

/** @param {string} fundCode */
export const qdiiValuation = (fundCode) => ['qdiiValuation', String(fundCode).trim()];

/** @param {string} code @param {string} authSegment */
export const relatedSectors = (code, authSegment) => ['relatedSectors', String(code).trim(), String(authSegment)];

/** @param {string} relatedSector */
export const fundSecid = (relatedSector) => ['fundSecid', String(relatedSector).trim()];

/** @param {string} secid */
export const eastSectorQuote = (secid) => ['eastSectorQuote', String(secid).trim()];

/** 交易驾驶舱风险面板：板块解析、日 K、资金流、资讯 */
export const boardSector = (fundCode) => ['boardSector', String(fundCode).trim()];
export const indexKlines = (secid) => ['indexKlines', String(secid).trim()];
export const indexFundFlow = (secid) => ['indexFundFlow', String(secid).trim()];
export const sectorNews = (keyword) => ['sectorNews', String(keyword).trim()];
export const fundTradeRules = (fundCode) => ['fundTradeRules', String(fundCode).trim()];
export const fundAnnouncements = (fundCode) => ['fundAnnouncements', String(fundCode).trim()];

/** @param {string} fundCode */
export const pingzhongdata = (fundCode) => ['pingzhongdata', String(fundCode).trim()];

/** @param {string} code @param {string} range @param {string} netValueType */
export const fundHistory = (code, range, netValueType = 'unit') => ['fundHistory', code, range, netValueType];
export const fundValuationTrend = (code, range) => ['fundValuationTrend', code, range];
export const fundData = (code, source) => ['fundData', code, source];
export const marketStatus = () => ['marketStatus'];

/** @param {string} val */
export const fundSearch = (val) => ['fundSearch', String(val).trim()];

export const eastmoneyFundcodeSearchList = () => ['eastmoneyFundcodeSearchList'];

/** @param {string} fundCode @param {string} dateStr */
export const ocrFundChart = (fundCode, dateStr) => ['ocrFundChart', String(fundCode).trim(), dateStr];

/** @param {string} userId */
export const ocrDailyRemaining = (userId) => ['ocrDailyRemaining', String(userId || '').trim()];

/** @param {string} fundCode */
export const fundConfirmDays = (fundCode) => ['fundConfirmDays', String(fundCode).trim()];

/** @param {string} code @param {string} jzrq @param {number} actualZzl */
export const bestValuationSource = (code, jzrq, actualZzl) => [
  'bestValuationSource',
  String(code).trim(),
  jzrq,
  actualZzl
];

/** @param {string} fundCode */
export const fundBestSource = (fundCode) => ['fundBestSource', String(fundCode).trim()];

/** @param {string} fundCode */
export const isQdiiFund = (fundCode) => ['isQdiiFund', String(fundCode).trim()];

/** @param {string} fundCode - 天天基金 FundValuationLast 批量估值接口缓存键 */
export const fundValuationLast = (fundCode) => ['fundValuationLast', String(fundCode).trim()];
