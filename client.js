window.__ModuleLoader__.load({
  id: 'dsh-floating-tools',
  factory(require) {
    const { createElement: h, useCallback, useEffect, useMemo, useRef, useState } = require('react');

    const STORAGE_KEYS = {
      memo: 'dsh.floating-tools.memo.v1',
      tab: 'dsh.floating-tools.tab.v1',
      legalSubTab: 'dsh.floating-tools.legal-subtab.v1',
      pinned: 'dsh.floating-tools.pinned.v1',
      calcHistory: 'dsh.floating-tools.calc-history.v1',
    };

    const STYLE_ID = 'dsh-floating-tools-styles';

    function readStorage(key, fallback = '') {
      try {
        const value = localStorage.getItem(key);
        return value === null ? fallback : value;
      } catch {
        return fallback;
      }
    }

    function writeStorage(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* Ignore storage quota or private browsing restrictions. */
      }
    }

    function normalizeExpression(raw) {
      return String(raw ?? '')
        .replace(/[\s,，]/g, '')
        .replace(/[×xX＊]/g, '*')
        .replace(/[÷／]/g, '/')
        .replace(/[−–—]/g, '-')
        .replace(/（/g, '(')
        .replace(/）/g, ')')
        .replace(/％/g, '%');
    }

    /**
     * Safe recursive-descent arithmetic evaluator (no eval / Function).
     * Supports +, -, *, /, parentheses, unary +/-, and postfix %.
     */
    function evaluateExpression(raw) {
      const expr = normalizeExpression(raw);
      if (!expr) return { ok: false, error: '' };
      if (expr.length > 200) return { ok: false, error: '表达式过长' };

      let pos = 0;

      function peek() {
        return expr[pos];
      }

      function consume() {
        return expr[pos++];
      }

      function parseExpression() {
        let left = parseTerm();
        while (peek() === '+' || peek() === '-') {
          const op = consume();
          const right = parseTerm();
          left = op === '+' ? left + right : left - right;
        }
        return left;
      }

      function parseTerm() {
        let left = parseUnary();
        while (peek() === '*' || peek() === '/') {
          const op = consume();
          const right = parseUnary();
          if (op === '/') {
            if (right === 0) throw new Error('除数不能为 0');
            left = left / right;
          } else {
            left = left * right;
          }
        }
        return left;
      }

      function parseUnary() {
        if (peek() === '+') {
          consume();
          return parseUnary();
        }
        if (peek() === '-') {
          consume();
          return -parseUnary();
        }
        return parsePostfix();
      }

      function parsePostfix() {
        let value = parsePrimary();
        while (peek() === '%') {
          consume();
          value = value / 100;
        }
        return value;
      }

      function parsePrimary() {
        if (peek() === '(') {
          consume();
          const value = parseExpression();
          if (peek() !== ')') throw new Error('括号未闭合');
          consume();
          return value;
        }
        const start = pos;
        let sawDigit = false;
        let sawDot = false;
        while (pos < expr.length) {
          const ch = expr[pos];
          if (ch >= '0' && ch <= '9') {
            sawDigit = true;
            pos++;
          } else if (ch === '.' && !sawDot) {
            sawDot = true;
            pos++;
          } else {
            break;
          }
        }
        if (!sawDigit) {
          throw new Error('表达式格式有误');
        }
        const num = Number(expr.slice(start, pos));
        if (!Number.isFinite(num)) throw new Error('数值超出范围');
        return num;
      }

      try {
        const rawValue = parseExpression();
        if (pos !== expr.length) {
          return { ok: false, error: '表达式格式有误' };
        }
        if (!Number.isFinite(rawValue)) {
          return { ok: false, error: '计算结果无效' };
        }
        const rounded = Object.is(rawValue, -0) ? 0 : Number(rawValue.toPrecision(12));
        return { ok: true, value: rounded, normalized: expr };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : '计算错误' };
      }
    }

    function formatDisplayNumber(num) {
      if (!Number.isFinite(num)) return '';
      const abs = Math.abs(num);
      if (abs !== 0 && (abs >= 1e13 || abs < 1e-9)) {
        return num.toExponential(6).replace(/\.?0+e/, 'e');
      }
      const [intPart, decPart] = String(num).split('.');
      const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return decPart !== undefined ? `${groupedInt}.${decPart}` : groupedInt;
    }

    function smartParenToken(expr) {
      let balance = 0;
      for (const ch of expr) {
        if (ch === '(') balance++;
        else if (ch === ')') balance = Math.max(0, balance - 1);
      }
      const last = expr.slice(-1);
      if (balance > 0 && (/\d|\)|%/.test(last))) return ')';
      if (/\d|\)|%/.test(last)) return '×(';
      return '(';
    }

    function parseMoney(raw) {
      const cleaned = String(raw ?? '').replace(/[\s,，元]/g, '');
      if (!cleaned) return 0;
      const num = Number(cleaned);
      return Number.isFinite(num) && num >= 0 ? num : NaN;
    }

    function parseNonNegativeNumber(raw, { integer = false } = {}) {
      const cleaned = String(raw ?? '').trim();
      if (!cleaned) return 0;
      const num = Number(cleaned);
      if (!Number.isFinite(num) || num < 0) return NaN;
      return integer ? Math.floor(num) : num;
    }

    function round2(num) {
      return Math.round((num + Number.EPSILON) * 100) / 100;
    }

    function formatYuan(num) {
      if (!Number.isFinite(num)) return '-';
      const fixed = round2(num).toFixed(2);
      const [intPart, decPart] = fixed.split('.');
      const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return decPart === '00' ? `${grouped} 元` : `${grouped}.${decPart} 元`;
    }

    /**
     * 《诉讼费用交纳办法》第13条、第14条计算
     */
    function calcPropertyAcceptFee(x) {
      if (x <= 0) return 0;
      if (x <= 10000) return 50;
      if (x <= 100000) return round2(x * 0.025 - 200);
      if (x <= 200000) return round2(x * 0.02 + 300);
      if (x <= 500000) return round2(x * 0.015 + 1300);
      if (x <= 1000000) return round2(x * 0.01 + 3800);
      if (x <= 2000000) return round2(x * 0.009 + 4800);
      if (x <= 5000000) return round2(x * 0.008 + 6800);
      if (x <= 10000000) return round2(x * 0.007 + 11800);
      if (x <= 20000000) return round2(x * 0.006 + 21800);
      return round2(x * 0.005 + 41800);
    }

    function calcPreservationFee(x) {
      if (x <= 0) return 30;
      if (x <= 1000) return 30;
      if (x <= 100000) return round2(x * 0.01 + 20);
      return Math.min(5000, round2(x * 0.005 + 520));
    }

    function calcExecutionFee(x) {
      if (x <= 0) return 0;
      if (x <= 10000) return 50;
      if (x <= 500000) return round2(x * 0.015 - 100);
      if (x <= 5000000) return round2(x * 0.01 + 2400);
      if (x <= 10000000) return round2(x * 0.005 + 27400);
      return round2(x * 0.001 + 67400);
    }

    function calcLitigationFees({
      caseType = 'property',
      amount = 0,
      halfAccept = false,
      includeAccept = true,
      includePreservation = false,
      includeExecution = false,
      includePaymentOrder = false,
    }) {
      let baseAccept = 0;
      let note = '';
      if (caseType === 'property') {
        baseAccept = calcPropertyAcceptFee(amount);
      } else if (caseType === 'divorce') {
        const extra = amount > 200000 ? round2((amount - 200000) * 0.005) : 0;
        baseAccept = 300 + extra;
        note = '离婚基础受理费 50~300 元（按 300 元计），超 20 万部分按 0.5%';
      } else if (caseType === 'personality') {
        let extra = 0;
        if (amount > 100000) extra = round2(50000 * 0.01 + (amount - 100000) * 0.005);
        else if (amount > 50000) extra = round2((amount - 50000) * 0.01);
        baseAccept = 500 + extra;
        note = '人格权基础受理费 100~500 元（按 500 元计），5~10 万按 1%，超 10 万按 0.5%';
      } else if (caseType === 'ip') {
        baseAccept = amount > 0 ? calcPropertyAcceptFee(amount) : 1000;
        note = amount > 0 ? '有争议金额按财产案件标准' : '无争议金额 500~1,000 元（按 1,000 元计）';
      } else if (caseType === 'labor') {
        baseAccept = 10;
        note = '劳动争议案件每件 10 元';
      } else if (caseType === 'admin') {
        baseAccept = 50;
        note = '一般行政案件 50 元/件（商标、专利、海事 100 元/件）';
      } else if (caseType === 'jurisdiction') {
        baseAccept = 100;
        note = '管辖权异议不成立 50~100 元/件（按 100 元计）';
      }

      const acceptFee = includeAccept ? round2(baseAccept * (halfAccept ? 0.5 : 1)) : 0;
      const preservationFee = includePreservation ? calcPreservationFee(amount) : 0;
      const executionFee = includeExecution ? (amount > 0 ? calcExecutionFee(amount) : 500) : 0;
      const paymentOrderFee = includePaymentOrder ? round2(calcPropertyAcceptFee(amount) / 3) : 0;
      const total = round2(acceptFee + preservationFee + executionFee + paymentOrderFee);

      return {
        acceptFee,
        preservationFee,
        executionFee,
        paymentOrderFee,
        total,
        note,
      };
    }

    /**
     * 国务院《仲裁委员会仲裁收费办法》超额累进基准
     */
    function calcArbitrationAcceptFee(x) {
      if (x <= 0) return 0;
      if (x <= 1000) return 100;
      if (x <= 50000) return round2(100 + (x - 1000) * 0.05);
      if (x <= 100000) return round2(2550 + (x - 50000) * 0.04);
      if (x <= 200000) return round2(4550 + (x - 100000) * 0.03);
      if (x <= 500000) return round2(7550 + (x - 200000) * 0.02);
      if (x <= 1000000) return round2(13550 + (x - 500000) * 0.01);
      return round2(18550 + (x - 1000000) * 0.005);
    }

    function calcArbitrationFees({ amount = 0, handlingRatio = 0.3 }) {
      const acceptFee = calcArbitrationAcceptFee(amount);
      const handlingFee = amount > 0 ? round2(acceptFee * handlingRatio) : 0;
      const total = round2(acceptFee + handlingFee);
      return { acceptFee, handlingFee, total };
    }

    // 中国货币网历史公告为最新区间的核对来源。
    const LPR_CHECKED_THROUGH = '2026-11-28';
    const LPR_AFTER_CHECK_NOTE = `晚于 ${LPR_CHECKED_THROUGH} 的日期暂按最近公布的利率测算。`;
    const LPR_HISTORY_URL = 'https://www.chinamoney.com.cn/chinese/bklpr/';
    const LPR_HISTORY = [
      { date: '2019-08-20', '1y': 0.0425, '5y': 0.0485 },
      { date: '2019-09-20', '1y': 0.0420, '5y': 0.0485 },
      { date: '2019-11-20', '1y': 0.0415, '5y': 0.0480 },
      { date: '2020-02-20', '1y': 0.0405, '5y': 0.0475 },
      { date: '2020-04-20', '1y': 0.0385, '5y': 0.0465 },
      { date: '2021-12-20', '1y': 0.0380, '5y': 0.0465 },
      { date: '2022-01-20', '1y': 0.0370, '5y': 0.0460 },
      { date: '2022-05-20', '1y': 0.0370, '5y': 0.0445 },
      { date: '2022-08-22', '1y': 0.0365, '5y': 0.0430 },
      { date: '2023-06-20', '1y': 0.0355, '5y': 0.0420 },
      { date: '2023-08-21', '1y': 0.0345, '5y': 0.0420 },
      { date: '2024-02-20', '1y': 0.0345, '5y': 0.0395 },
      { date: '2024-07-22', '1y': 0.0335, '5y': 0.0385 },
      { date: '2024-10-21', '1y': 0.0310, '5y': 0.0360 },
      { date: '2025-05-20', '1y': 0.0300, '5y': 0.0350 },
    ];

    // 2019-08-20 之前中国人民银行金融机构人民币贷款基准利率表
    const PBOC_BENCHMARK_HISTORY = [
      { date: '2006-08-19', '1y': 0.0612, '5y': 0.0684 },
      { date: '2007-03-18', '1y': 0.0639, '5y': 0.0711 },
      { date: '2007-05-19', '1y': 0.0657, '5y': 0.0720 },
      { date: '2007-07-21', '1y': 0.0684, '5y': 0.0738 },
      { date: '2007-08-22', '1y': 0.0702, '5y': 0.0756 },
      { date: '2007-09-15', '1y': 0.0729, '5y': 0.0783 },
      { date: '2007-12-21', '1y': 0.0747, '5y': 0.0783 },
      { date: '2008-09-16', '1y': 0.0720, '5y': 0.0774 },
      { date: '2008-10-09', '1y': 0.0693, '5y': 0.0747 },
      { date: '2008-10-30', '1y': 0.0666, '5y': 0.0720 },
      { date: '2008-11-27', '1y': 0.0558, '5y': 0.0612 },
      { date: '2008-12-23', '1y': 0.0531, '5y': 0.0594 },
      { date: '2010-10-20', '1y': 0.0556, '5y': 0.0614 },
      { date: '2010-12-26', '1y': 0.0581, '5y': 0.0640 },
      { date: '2011-02-09', '1y': 0.0606, '5y': 0.0660 },
      { date: '2011-04-06', '1y': 0.0631, '5y': 0.0680 },
      { date: '2011-07-07', '1y': 0.0656, '5y': 0.0705 },
      { date: '2012-06-08', '1y': 0.0631, '5y': 0.0680 },
      { date: '2012-07-06', '1y': 0.0600, '5y': 0.0655 },
      { date: '2014-11-22', '1y': 0.0560, '5y': 0.0615 },
      { date: '2015-03-01', '1y': 0.0535, '5y': 0.0590 },
      { date: '2015-05-11', '1y': 0.0510, '5y': 0.0565 },
      { date: '2015-06-28', '1y': 0.0485, '5y': 0.0540 },
      { date: '2015-08-26', '1y': 0.0460, '5y': 0.0515 },
      { date: '2015-10-24', '1y': 0.0435, '5y': 0.0490 },
    ];

    function toUtcDayNumber(dateStr) {
      if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return NaN;
      const [y, m, d] = dateStr.split('-').map(Number);
      const date = new Date(0);
      date.setUTCFullYear(y, m - 1, d);
      if (y < 1 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return NaN;
      return date.getTime() / 86400000;
    }

    function fromUtcDayNumber(dayNum) {
      const dt = new Date(dayNum * 86400000);
      const y = String(dt.getUTCFullYear()).padStart(4, '0');
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }

    function diffDays(startStr, endStr, dayCountMethod = 'one') {
      const startDay = toUtcDayNumber(startStr);
      const endDay = toUtcDayNumber(endStr);
      if (Number.isNaN(startDay) || Number.isNaN(endDay) || endDay < startDay) return 0;
      return dayCountMethod === 'both' ? (endDay - startDay + 1) : (endDay - startDay);
    }

    // Static dates and unchanged announcements need processing only once per plugin load.
    const INTEREST_TIMELINES = {};
    for (const term of ['1y', '5y']) {
      const rows = [
        ...PBOC_BENCHMARK_HISTORY.map(row => ({ day: toUtcDayNumber(row.date), rate: row[term], source: '央行基准' })),
        ...LPR_HISTORY.map(row => ({ day: toUtcDayNumber(row.date), rate: row[term], source: 'LPR' })),
      ];
      INTEREST_TIMELINES[term] = rows.filter((row, i) =>
        i === 0 || row.rate !== rows[i - 1].rate || row.source !== rows[i - 1].source);
    }
    const LPR_COVERAGE_END = toUtcDayNumber(LPR_CHECKED_THROUGH) + 1;

    /**
     * LPR 历史分段计息（2019-08-20 前自动衔接央行贷款基准利率）。
     * 采用半开区间 [startDay, exclusiveEnd) 切分，严格保证各段天数之和等于总天数，
     * 避免“算头不算尾”跨调息日漏算天数。
     */
    function calcSegmentedLprInterest({
      principal = 0,
      startDate = '',
      endDate = '',
      lprTerm = '1y',
      multiplier = 1,
      dayCountMethod = 'one',
      yearBasis = 365,
      manualAnnualRate = '',
    }) {
      if (!Number.isFinite(principal) || principal < 0) {
        return { ok: false, error: '请输入有效本金' };
      }
      if (!Number.isFinite(multiplier) || multiplier <= 0) {
        return { ok: false, error: '请输入有效利率倍率' };
      }
      const startDay = toUtcDayNumber(startDate);
      const endDay = toUtcDayNumber(endDate);
      if (Number.isNaN(startDay) || Number.isNaN(endDay)) {
        return { ok: false, error: startDate && endDate ? '请输入有效的起止日期' : '' };
      }
      if (endDay < startDay) {
        return { ok: false, error: '截止日期不能早于起算日期' };
      }
      const exclusiveEnd = dayCountMethod === 'both' ? endDay + 1 : endDay;
      const totalDays = exclusiveEnd - startDay;
      if (totalDays <= 0 || principal === 0) {
        return { ok: true, totalDays, interest: 0, total: round2(principal), segments: [] };
      }

      const key = lprTerm === '5y' ? '5y' : '1y';
      const timeline = INTEREST_TIMELINES[key];
      const firstDay = timeline[0].day;
      let manualInfo;
      const uncovered = startDay < firstDay
        ? { start: fromUtcDayNumber(startDay), end: fromUtcDayNumber(Math.min(exclusiveEnd, firstDay) - 1) }
        : undefined;
      if (uncovered) {
        const rateLabel = String(manualAnnualRate).trim();
        const rate = Number(rateLabel) / 100;
        if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(rateLabel) || !Number.isFinite(rate)) {
          return {
            ok: false, uncovered,
            error: `内置利率表起于 ${PBOC_BENCHMARK_HISTORY[0].date}。请手填此前区间已核实的适用年利率。`,
          };
        }
        manualInfo = { rate, source: '手填年利率', rateLabel };
      }

      const segments = [];
      let rawTotalInterest = 0;
      let cur = startDay;
      let rateIndex = timeline.findLastIndex(node => node.day <= cur);
      while (cur < exclusiveEnd) {
        const info = rateIndex < 0 ? manualInfo : timeline[rateIndex];
        const nextDay = timeline[rateIndex + 1]?.day ?? Infinity;
        const segExclusiveEnd = Math.min(nextDay, exclusiveEnd);
        const segDays = segExclusiveEnd - cur;
        const segInterestRaw = (principal * info.rate * (info.rateLabel === undefined ? multiplier : 1) * segDays) / yearBasis;
        rawTotalInterest += segInterestRaw;
        segments.push({
          start: fromUtcDayNumber(cur),
          end: fromUtcDayNumber(segExclusiveEnd - 1),
          days: segDays,
          rate: info.rate,
          source: info.source,
          ...(info.rateLabel === undefined ? {} : { rateLabel: info.rateLabel }),
          interest: round2(segInterestRaw),
        });
        cur = segExclusiveEnd;
        rateIndex++;
      }

      const interest = round2(rawTotalInterest);
      const total = round2(principal + interest);
      if (!Number.isFinite(interest) || !Number.isFinite(total)) {
        return { ok: false, uncovered, error: '计息金额超出计算范围，请核对本金与利率。' };
      }
      return {
        ok: true,
        totalDays,
        interest,
        total,
        segments,
        ...(uncovered ? { uncovered } : {}),
        ...(exclusiveEnd > LPR_COVERAGE_END ? { afterCheckedThrough: true } : {}),
      };
    }

    function calcInterest({
      mode = 'general',
      principal = 0,
      days = 0,
      rate = 0,
      rateUnit = 'year',
      yearBasis = 365,
    }) {
      if (principal <= 0 || days <= 0) {
        return { interest: 0, total: round2(principal) };
      }
      let interest = 0;
      if (mode === 'delay') {
        // 《民事诉讼法》及司法解释：迟延履行期间债务利息按日万分之 1.75
        interest = round2(principal * 0.000175 * days);
      } else if (rate > 0) {
        if (rateUnit === 'year') {
          interest = round2(principal * (rate / 100) * (days / yearBasis));
        } else if (rateUnit === 'month') {
          interest = round2(principal * (rate / 1000) * (days / 30));
        } else {
          // 日利率（万分之）
          interest = round2(principal * (rate / 10000) * days);
        }
      }
      return {
        interest,
        total: round2(principal + interest),
      };
    }

    const CSS_TEXT = `
.dsh-ft-root {
  position: fixed;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  z-index: 950;
  font-family: inherit;
  color: var(--dsw-alias-label-primary, #181E27);
  pointer-events: none;
}

.dsh-ft-dock {
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 5px;
  background: var(--dsw-alias-bg-elevated, #FFFFFF);
  border: 1px solid var(--dsw-alias-border-l2, #D8DFE8);
  border-right: none;
  border-radius: 12px 0 0 12px;
  box-shadow: -3px 4px 16px rgba(15, 23, 42, 0.12);
  transition: opacity 180ms ease, transform 180ms ease;
  cursor: pointer;
  user-select: none;
}

.dsh-ft-dock-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 38px;
  min-height: 48px;
  padding: 8px 3px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #3A4454);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.dsh-ft-dock-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(30, 58, 95, 0.06));
  color: var(--dsw-alias-brand-primary, #1E3A5F);
}

.dsh-ft-dock-label {
  font-size: 12px;
  line-height: 1.4;
  writing-mode: vertical-rl;
  letter-spacing: 2px;
}

.dsh-ft-todo-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0;
}

.dsh-ft-dock-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #1E3A5F);
  outline-offset: 1px;
}

.dsh-ft-panel {
  pointer-events: auto;
  position: absolute;
  right: 56px;
  top: 50%;
  width: 368px;
  max-width: calc(100vw - 80px);
  max-height: min(580px, calc(100vh - 40px));
  display: flex;
  flex-direction: column;
  background: var(--dsw-alias-bg-elevated, #FFFFFF);
  border: 1px solid var(--dsw-alias-border-l2, #D8DFE8);
  border-right: none;
  border-radius: 14px 0 0 14px;
  box-shadow: -8px 8px 28px rgba(15, 23, 42, 0.16);
  overflow: hidden;
  transform: translate(100%, -50%);
  opacity: 0;
  visibility: hidden;
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, visibility 200ms;
}

.dsh-ft-panel[data-open="true"] {
  transform: translate(0, -50%);
  opacity: 1;
  visibility: visible;
}

.dsh-ft-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  background: var(--dsw-alias-bg-layer-1, #F5F6F8);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #E4E8EE);
}

.dsh-ft-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  background: var(--dsw-alias-bg-base, #FFFFFF);
  padding: 3px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l1, #E4E8EE);
}

.dsh-ft-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #3A4454);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.dsh-ft-tab[data-active="true"] {
  background: var(--dsw-alias-button-info-fill, #1E3A5F);
  color: var(--dsw-alias-label-on-color, #FFFFFF);
}

.dsh-ft-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dsh-ft-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 26px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #5E6A7D);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.dsh-ft-icon-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(30, 58, 95, 0.06));
  color: var(--dsw-alias-label-primary, #181E27);
}

.dsh-ft-icon-btn[data-active="true"] {
  background: var(--dsw-alias-interactive-bg-active, #E4E8EE);
  border-color: var(--dsw-alias-border-l2, #D8DFE8);
  color: var(--dsw-alias-brand-primary, #1E3A5F);
}

.dsh-ft-body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  padding: 12px;
  gap: 10px;
  overflow-y: auto;
}

.dsh-ft-memo-textarea {
  width: 100%;
  height: 310px;
  min-height: 220px;
  max-height: 360px;
  box-sizing: border-box;
  resize: none;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, #D8DFE8);
  background: var(--dsw-alias-bg-base, #FFFFFF);
  color: var(--dsw-alias-label-primary, #181E27);
  font: inherit;
  font-size: 13.5px;
  line-height: 1.6;
  outline: none;
  transition: border-color 140ms ease;
}

.dsh-ft-memo-textarea:focus {
  border-color: var(--dsw-alias-border-selected, #1E3A5F);
}

.dsh-ft-memo-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #5E6A7D);
}

.dsh-ft-btn-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dsh-ft-small-btn {
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #D8DFE8);
  background: var(--dsw-alias-bg-layer-1, #F5F6F8);
  color: var(--dsw-alias-label-secondary, #3A4454);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.dsh-ft-small-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover-solid, #EEF1F5);
}

.dsh-ft-small-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.dsh-ft-calc-screen {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, #D8DFE8);
  background: var(--dsw-alias-bg-layer-1, #F5F6F8);
}

.dsh-ft-calc-input {
  width: 100%;
  box-sizing: border-box;
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #3A4454);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  text-align: right;
  outline: none;
}

.dsh-ft-calc-result-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-height: 32px;
}

.dsh-ft-calc-result {
  flex: 1 1 auto;
  text-align: right;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 22px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #181E27);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-ft-calc-error {
  font-size: 12px;
  color: #dc2626;
  text-align: right;
}

.dsh-ft-calc-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
}

.dsh-ft-key {
  height: 38px;
  border: 1px solid var(--dsw-alias-border-l1, #E4E8EE);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base, #FFFFFF);
  color: var(--dsw-alias-label-primary, #181E27);
  font-size: 15px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 100ms ease, transform 60ms ease;
}

.dsh-ft-key:hover {
  background: var(--dsw-alias-interactive-bg-hover-solid, #EEF1F5);
}

.dsh-ft-key:active {
  transform: scale(0.97);
}

.dsh-ft-key[data-kind="op"] {
  background: var(--dsw-alias-bg-layer-1, #F5F6F8);
  color: var(--dsw-alias-brand-primary, #1E3A5F);
  font-weight: 600;
}

.dsh-ft-key[data-kind="eq"] {
  background: var(--dsw-alias-button-info-fill, #1E3A5F);
  border-color: var(--dsw-alias-button-info-fill, #1E3A5F);
  color: var(--dsw-alias-label-on-color, #FFFFFF);
  font-weight: 600;
}

.dsh-ft-key[data-kind="eq"]:hover {
  background: var(--dsw-alias-button-info-hover, #162D4A);
}

.dsh-ft-history {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 92px;
  overflow-y: auto;
  border-top: 1px solid var(--dsw-alias-border-l1, #E4E8EE);
  padding-top: 8px;
}

.dsh-ft-history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, #5E6A7D);
}

.dsh-ft-history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #3A4454);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  cursor: pointer;
  text-align: left;
}

.dsh-ft-history-item:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(30, 58, 95, 0.05));
}

.dsh-ft-subtabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 3px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, #F5F6F8);
  border: 1px solid var(--dsw-alias-border-l1, #E4E8EE);
}

.dsh-ft-subtab {
  padding: 5px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #3A4454);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.dsh-ft-subtab[data-active="true"] {
  background: var(--dsw-alias-bg-base, #FFFFFF);
  color: var(--dsw-alias-brand-primary, #1E3A5F);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  font-weight: 600;
}

.dsh-ft-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-ft-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-ft-field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.dsh-ft-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #3A4454);
}

.dsh-ft-input,
.dsh-ft-select {
  width: 100%;
  box-sizing: border-box;
  height: 32px;
  min-height: 32px;
  margin: 0;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2, #D8DFE8);
  background-color: var(--dsw-alias-bg-base, #FFFFFF);
  color: var(--dsw-alias-label-primary, #181E27);
  font: inherit;
  font-size: 13px;
  line-height: 30px;
  vertical-align: middle;
  outline: none;
}

.dsh-ft-select {
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
  padding: 0 26px 0 9px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%235E6A7D' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 8px center;
  background-size: 12px 12px;
  text-overflow: ellipsis;
  cursor: pointer;
}

.dsh-ft-input:focus,
.dsh-ft-select:focus {
  border-color: var(--dsw-alias-border-selected, #1E3A5F);
}

.dsh-ft-checks {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 10px;
  padding: 6px 2px;
}

.dsh-ft-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--dsw-alias-label-primary, #181E27);
  cursor: pointer;
  user-select: none;
}

.dsh-ft-quick-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.dsh-ft-pill {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, #D8DFE8);
  background: var(--dsw-alias-bg-layer-1, #F5F6F8);
  color: var(--dsw-alias-label-secondary, #3A4454);
  font-size: 11.5px;
  cursor: pointer;
}

.dsh-ft-pill:hover {
  border-color: var(--dsw-alias-border-selected, #1E3A5F);
  color: var(--dsw-alias-brand-primary, #1E3A5F);
}

.dsh-ft-result-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, #D8DFE8);
  background: var(--dsw-alias-bg-layer-1, #F5F6F8);
}

.dsh-ft-result-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary, #3A4454);
}

.dsh-ft-result-total {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--dsw-alias-border-l2, #D8DFE8);
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #181E27);
}

.dsh-ft-result-total-num {
  font-size: 18px;
  color: var(--dsw-alias-brand-primary, #1E3A5F);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.dsh-ft-hint {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, #5E6A7D);
}

.dsh-ft-segments {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 132px;
  overflow-y: auto;
  padding-top: 6px;
  border-top: 1px solid var(--dsw-alias-border-l1, #E4E8EE);
}

.dsh-ft-seg-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--dsw-alias-label-secondary, #3A4454);
}
`;

    function MemoIcon() {
      return h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }),
        h('polyline', { points: '14 2 14 8 20 8' }),
        h('line', { x1: 8, y1: 13, x2: 16, y2: 13 }),
        h('line', { x1: 8, y1: 17, x2: 13, y2: 17 })
      );
    }

    function CalcIcon() {
      return h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('rect', { x: 4, y: 2, width: 16, height: 20, rx: 2 }),
        h('line', { x1: 8, y1: 6, x2: 16, y2: 6 }),
        h('line', { x1: 8, y1: 11, x2: 8.01, y2: 11 }),
        h('line', { x1: 12, y1: 11, x2: 12.01, y2: 11 }),
        h('line', { x1: 16, y1: 11, x2: 16.01, y2: 11 }),
        h('line', { x1: 8, y1: 15, x2: 8.01, y2: 15 }),
        h('line', { x1: 12, y1: 15, x2: 12.01, y2: 15 }),
        h('line', { x1: 16, y1: 15, x2: 16.01, y2: 15 }),
        h('line', { x1: 8, y1: 19, x2: 16, y2: 19 })
      );
    }

    function ScaleIcon() {
      return h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'm16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z' }),
        h('path', { d: 'm2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z' }),
        h('path', { d: 'M7 21h10' }),
        h('path', { d: 'M12 3v18' }),
        h('path', { d: 'M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2' })
      );
    }

    function createMemoBuffer(storage, key, serialize = async task => task(), {
      draftStorage,
      canFlushSync = () => true,
    } = {}) {
      const draftKey = key + '.draft';
      let text = '';
      let saved = '';
      let conflict = null;
      let dirty = false;
      let status = '已自动保存';
      let revision = 0;
      let hydrated = false;
      let checkpointValue = null;

      function hydrate() {
        if (hydrated) return;
        hydrated = true;
        try {
          const raw = draftStorage?.().getItem(draftKey) ?? null;
          const draft = JSON.parse(raw);
          if (typeof draft?.text !== 'string' || typeof draft.saved !== 'string'
            || !(draft.conflict === null || typeof draft.conflict === 'string')) return;
          checkpointValue = raw;
          ({ text, saved, conflict } = draft);
          dirty = text !== saved || conflict !== null;
          if (dirty) status = '草稿已恢复，尚未保存';
        } catch {
          // The shared memo remains usable when tab storage is unavailable.
        }
      }

      function checkpoint(replace = false) {
        if (!draftStorage) return false;
        try {
          const store = draftStorage();
          const current = store.getItem(draftKey);
          if (!dirty) {
            // A pending save from an unloaded instance must leave a newer draft alone.
            if (checkpointValue !== null && current === checkpointValue) store.removeItem(draftKey);
            checkpointValue = null;
            return true;
          }
          const next = JSON.stringify({ text, saved, conflict });
          if (!replace && checkpointValue !== null && current !== checkpointValue && current !== next) return false;
          if (current !== next) store.setItem(draftKey, next);
          checkpointValue = next;
          return true;
        } catch {
          return false;
        }
      }

      function superseded() {
        try {
          return checkpointValue !== null && draftStorage().getItem(draftKey) !== checkpointValue;
        } catch {
          return false;
        }
      }

      function reconcile(current) {
        if (dirty && current !== saved && current !== text) {
          conflict = current;
          status = '检测到其他窗口更新，本稿未保存';
        } else if (!dirty || current === text) {
          text = saved = current;
          dirty = false;
          conflict = null;
          status = '已同步';
        }
      }

      function refresh() {
        hydrate();
        try {
          reconcile(storage().getItem(key) ?? '');
          checkpoint();
        } catch {
          status = '无法读取本地备忘录';
        }
      }

      function edit(value) {
        hydrate();
        revision++;
        text = value;
        dirty = text !== saved || conflict !== null;
        if (conflict === null) status = dirty ? '保存中…' : '已自动保存';
        checkpoint(true);
      }

      async function save(useThisDraft = false) {
        const confirmedOtherDraft = useThisDraft ? conflict : null;
        const confirmedRevision = revision;
        try {
          return await serialize(() => {
            if (useThisDraft && confirmedRevision !== revision) return false;
            return commit(confirmedOtherDraft);
          });
        } catch {
          status = '保存失败，草稿仍在当前窗口';
          return false;
        }
      }

      function commit(confirmedOtherDraft) {
        if (!dirty) return true;
        if (superseded()) return false;
        if (conflict !== null && confirmedOtherDraft === null) return false;
        try {
          const store = storage();
          const current = store.getItem(key) ?? '';
          const expected = confirmedOtherDraft ?? saved;
          if (current !== expected) {
            reconcile(current);
            if (dirty) {
              conflict = current;
              status = '检测到其他窗口更新，本稿未保存';
            }
            checkpoint();
            return !dirty;
          }
          if (text !== current) store.setItem(key, text);
          saved = text;
          dirty = false;
          conflict = null;
          status = '已自动保存';
          checkpoint();
          return true;
        } catch {
          status = '保存失败，草稿仍在当前窗口';
          return false;
        }
      }

      function useOtherDraft() {
        const kept = text;
        try {
          text = saved = storage().getItem(key) ?? '';
          revision++;
          dirty = false;
          conflict = null;
          status = '已同步';
          checkpoint();
        } catch {
          status = '无法读取本地备忘录，草稿仍在当前窗口';
          return null;
        }
        return kept;
      }

      function restoreDraft(value) {
        edit(value);
        if (dirty) {
          conflict = saved;
          status = '草稿已恢复，尚未保存';
          checkpoint();
        }
      }

      function preserveOnUnload() {
        return !dirty || checkpoint() || (canFlushSync() && commit(null));
      }

      return { snapshot: () => ({ text, dirty, conflict, status }), refresh, edit, save, preserveOnUnload, useOtherDraft, restoreDraft };
    }

    // Keep pending edits in this tab across a remount or reload.
    const memoBuffer = createMemoBuffer(() => localStorage, STORAGE_KEYS.memo, async task => {
      const locks = globalThis.navigator?.locks;
      return locks ? locks.request(STORAGE_KEYS.memo, task) : task();
    }, { draftStorage: () => sessionStorage, canFlushSync: () => !globalThis.navigator?.locks });
    function guardUnsavedMemo(event, buffer = memoBuffer) {
      if (!buffer.preserveOnUnload()) {
        event.preventDefault();
        event.returnValue = true;
      }
    }

    function MemoPane() {
      const [view, setView] = useState(() => {
        memoBuffer.refresh();
        return memoBuffer.snapshot();
      });
      const { text, status: saveState, conflict, dirty } = view;
      const [copyState, setCopyState] = useState('idle');
      const [undoText, setUndoText] = useState(null);
      const mountedRef = useRef(true);
      const undoTimerRef = useRef(null);
      const copyTimerRef = useRef(null);

      const flushSave = useCallback(async (useThisDraft = false) => {
        await memoBuffer.save(useThisDraft);
        if (mountedRef.current) setView(memoBuffer.snapshot());
      }, []);

      function handleChange(event) {
        memoBuffer.edit(event.target.value);
        setView(memoBuffer.snapshot());
        void flushSave();
      }

      useEffect(() => {
        mountedRef.current = true;
        const restored = memoBuffer.snapshot();
        if (restored.dirty && restored.conflict === null) void flushSave();
        const onStorage = async event => {
          if (event.key !== STORAGE_KEYS.memo && event.key !== null) return;
          memoBuffer.refresh();
          // A storage event may arrive after we have already read its value.
          // Save only if the buffer still has a draft based on that value.
          const current = memoBuffer.snapshot();
          if (current.dirty && current.conflict === null) await memoBuffer.save();
          if (mountedRef.current) setView(memoBuffer.snapshot());
        };
        window.addEventListener('storage', onStorage);
        return () => {
          mountedRef.current = false;
          window.removeEventListener('storage', onStorage);
          void memoBuffer.save();
          if (undoTimerRef.current !== null) clearTimeout(undoTimerRef.current);
          if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        };
      }, [flushSave]);

      const handleCopy = async () => {
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          if (!mountedRef.current) return;
          setCopyState('ok');
        } catch {
          if (!mountedRef.current) return;
          setCopyState('error');
        }
        if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setCopyState('idle');
        }, 1600);
      };

      const offerUndo = (value, requireConfirmation = false) => {
        setUndoText({ value, requireConfirmation });
        if (undoTimerRef.current !== null) clearTimeout(undoTimerRef.current);
        undoTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setUndoText(null);
        }, 6000);
      };

      const handleClear = () => {
        if (!text) return;
        offerUndo(text);
        memoBuffer.edit('');
        setView(memoBuffer.snapshot());
        void flushSave();
      };

      const handleUndo = () => {
        if (undoText === null) return;
        if (undoText.requireConfirmation) {
          memoBuffer.restoreDraft(undoText.value);
          setView(memoBuffer.snapshot());
        } else {
          memoBuffer.edit(undoText.value);
          setView(memoBuffer.snapshot());
          void flushSave();
        }
        setUndoText(null);
      };

      const handleUseOther = () => {
        const draft = memoBuffer.useOtherDraft();
        if (draft !== null) offerUndo(draft, true);
        setView(memoBuffer.snapshot());
      };

      return h(
        'div',
        { className: 'dsh-ft-body', 'data-testid': 'dsh-ft-memo-pane' },
        h('textarea', {
          className: 'dsh-ft-memo-textarea',
          value: text,
          onChange: handleChange,
          onBlur: () => flushSave(),
          placeholder: '随手记点事情，或直接粘贴文字到这里…\n所有内容会自动保存在本地浏览器中。',
          'aria-label': '临时备忘录',
        }),
        h(
          'div',
          { className: 'dsh-ft-memo-footer' },
          h('span', { role: 'status' }, `${saveState} · ${text.length} 字`),
          h(
            'div',
            { className: 'dsh-ft-btn-row' },
            conflict !== null && h('button', {
              type: 'button', className: 'dsh-ft-small-btn', onClick: handleUseOther,
            }, '采用已保存版'),
            conflict !== null && h('button', {
              type: 'button', className: 'dsh-ft-small-btn', onClick: () => flushSave(true),
            }, '保存此稿'),
            dirty && conflict === null && saveState.startsWith('保存失败') && h('button', {
              type: 'button', className: 'dsh-ft-small-btn', onClick: () => flushSave(),
            }, '重试保存'),
            undoText !== null && h('button', {
              type: 'button',
              className: 'dsh-ft-small-btn',
              onClick: handleUndo,
            }, undoText.requireConfirmation ? '恢复草稿' : '撤销清空'),
            h('button', {
              type: 'button',
              className: 'dsh-ft-small-btn',
              disabled: !text,
              onClick: handleCopy,
            }, copyState === 'ok' ? '已复制 ✓' : copyState === 'error' ? '复制失败' : '复制'),
            h('button', {
              type: 'button',
              className: 'dsh-ft-small-btn',
              disabled: !text,
              onClick: handleClear,
            }, '清空')
          )
        )
      );
    }

    function CalculatorPane() {
      const [expr, setExpr] = useState('');
      const [committedResult, setCommittedResult] = useState('');
      const [errorMsg, setErrorMsg] = useState('');
      const [copyState, setCopyState] = useState('idle');
      const mountedRef = useRef(true);
      const copyTimerRef = useRef(null);
      const [history, setHistory] = useState(() => {
        try {
          const parsed = JSON.parse(readStorage(STORAGE_KEYS.calcHistory, '[]'));
          return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
        } catch {
          return [];
        }
      });
      const inputRef = useRef(null);

      useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
          if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        };
      }, []);

      const liveEval = useMemo(() => {
        if (!expr.trim()) return null;
        return evaluateExpression(expr);
      }, [expr]);

      const displayValue = useMemo(() => {
        if (errorMsg) return committedResult || '0';
        if (liveEval?.ok) return formatDisplayNumber(liveEval.value);
        if (committedResult) return committedResult;
        return '0';
      }, [errorMsg, liveEval, committedResult]);

      const rawCopyValue = useMemo(() => {
        if (liveEval?.ok) return String(liveEval.value);
        return committedResult.replace(/,/g, '');
      }, [liveEval, committedResult]);

      const appendToken = token => {
        setErrorMsg('');
        setExpr(prev => prev + token);
      };

      const handleClear = () => {
        setExpr('');
        setCommittedResult('');
        setErrorMsg('');
      };

      const handleBackspace = () => {
        setErrorMsg('');
        setExpr(prev => prev.slice(0, -1));
      };

      const handleEvaluate = () => {
        if (!expr.trim()) return;
        const res = evaluateExpression(expr);
        if (!res.ok) {
          setErrorMsg(res.error || '表达式格式有误');
          return;
        }
        const formatted = formatDisplayNumber(res.value);
        setErrorMsg('');
        setCommittedResult(formatted);
        const entry = { expr: res.normalized, result: String(res.value), formatted };
        setHistory(prev => {
          const next = [entry, ...prev.filter(item => item.expr !== entry.expr || item.result !== entry.result)].slice(0, 6);
          writeStorage(STORAGE_KEYS.calcHistory, JSON.stringify(next));
          return next;
        });
        setExpr(String(res.value));
      };

      const handleCopyResult = async () => {
        const valueToCopy = rawCopyValue || '0';
        try {
          await navigator.clipboard.writeText(valueToCopy);
          if (!mountedRef.current) return;
          setCopyState('ok');
        } catch {
          if (!mountedRef.current) return;
          setCopyState('error');
        }
        if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setCopyState('idle');
        }, 1500);
      };

      const handleKeyDown = e => {
        if (e.key === 'Enter' || e.key === '=') {
          e.preventDefault();
          handleEvaluate();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          handleClear();
        }
      };

      const keys = [
        { label: 'C', kind: 'op', onClick: handleClear },
        { label: '⌫', kind: 'op', onClick: handleBackspace },
        { label: '%', kind: 'op', onClick: () => appendToken('%') },
        { label: '÷', kind: 'op', onClick: () => appendToken('÷') },
        { label: '7', onClick: () => appendToken('7') },
        { label: '8', onClick: () => appendToken('8') },
        { label: '9', onClick: () => appendToken('9') },
        { label: '×', kind: 'op', onClick: () => appendToken('×') },
        { label: '4', onClick: () => appendToken('4') },
        { label: '5', onClick: () => appendToken('5') },
        { label: '6', onClick: () => appendToken('6') },
        { label: '−', kind: 'op', onClick: () => appendToken('-') },
        { label: '1', onClick: () => appendToken('1') },
        { label: '2', onClick: () => appendToken('2') },
        { label: '3', onClick: () => appendToken('3') },
        { label: '+', kind: 'op', onClick: () => appendToken('+') },
        { label: '( )', kind: 'op', onClick: () => appendToken(smartParenToken(expr)) },
        { label: '0', onClick: () => appendToken('0') },
        { label: '.', onClick: () => appendToken('.') },
        { label: '=', kind: 'eq', onClick: handleEvaluate },
      ];

      return h(
        'div',
        { className: 'dsh-ft-body', 'data-testid': 'dsh-ft-calc-pane' },
        h(
          'div',
          { className: 'dsh-ft-calc-screen' },
          h('input', {
            ref: inputRef,
            type: 'text',
            className: 'dsh-ft-calc-input',
            value: expr,
            onChange: e => {
              setErrorMsg('');
              setExpr(e.target.value);
            },
            onKeyDown: handleKeyDown,
            placeholder: '输入算式或点击下方按键…',
            'aria-label': '计算式输入',
          }),
          h(
            'div',
            { className: 'dsh-ft-calc-result-row' },
            h('button', {
              type: 'button',
              className: 'dsh-ft-small-btn',
              onClick: handleCopyResult,
              title: '复制当前计算结果',
            }, copyState === 'ok' ? '已复制 ✓' : copyState === 'error' ? '复制失败' : '复制结果'),
            h('div', { className: 'dsh-ft-calc-result', 'data-testid': 'dsh-ft-calc-result' }, displayValue)
          ),
          errorMsg && h('div', { className: 'dsh-ft-calc-error', role: 'alert' }, errorMsg)
        ),
        h(
          'div',
          { className: 'dsh-ft-calc-grid' },
          keys.map((item, idx) =>
            h('button', {
              key: `${item.label}-${idx}`,
              type: 'button',
              className: 'dsh-ft-key',
              'data-kind': item.kind || 'num',
              onClick: item.onClick,
            }, item.label)
          )
        ),
        history.length > 0 && h(
          'div',
          { className: 'dsh-ft-history' },
          h(
            'div',
            { className: 'dsh-ft-history-head' },
            h('span', null, '最近计算'),
            h('button', {
              type: 'button',
              className: 'dsh-ft-icon-btn',
              style: { height: '18px', fontSize: '11px', padding: '0 4px' },
              onClick: () => {
                setHistory([]);
                writeStorage(STORAGE_KEYS.calcHistory, '[]');
              },
            }, '清除')
          ),
          history.map((item, idx) =>
            h('button', {
              key: `${item.expr}-${idx}`,
              type: 'button',
              className: 'dsh-ft-history-item',
              title: '点击填入此算式',
              onClick: () => {
                setErrorMsg('');
                setExpr(item.expr);
                setCommittedResult(item.formatted);
              },
            },
            h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.expr),
            h('span', { style: { fontWeight: 600, flexShrink: 0 } }, `= ${item.formatted}`))
          )
        )
      );
    }

    function LegalCalcPane() {
      const [subTab, setSubTab] = useState(() => {
        const saved = readStorage(STORAGE_KEYS.legalSubTab, 'litigation');
        return ['litigation', 'arbitration', 'interest'].includes(saved) ? saved : 'litigation';
      });
      const [copyState, setCopyState] = useState('idle');
      const mountedRef = useRef(true);
      const copyTimerRef = useRef(null);

      useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
          if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        };
      }, []);

      // 诉讼费状态
      const [caseType, setCaseType] = useState('property');
      const [litAmountStr, setLitAmountStr] = useState('');
      const [halfAccept, setHalfAccept] = useState(false);
      const [includeAccept, setIncludeAccept] = useState(true);
      const [includePreservation, setIncludePreservation] = useState(false);
      const [includeExecution, setIncludeExecution] = useState(false);
      const [includePaymentOrder, setIncludePaymentOrder] = useState(false);

      // 仲裁费状态
      const [arbAmountStr, setArbAmountStr] = useState('');
      const [handlingRatio, setHandlingRatio] = useState(0.3);

      // 利息状态
      const [interestMode, setInterestMode] = useState('lpr');
      const [principalStr, setPrincipalStr] = useState('');
      const [startDate, setStartDate] = useState('');
      const [endDate, setEndDate] = useState('');
      const [dayCountMethod, setDayCountMethod] = useState('one');
      const [daysStr, setDaysStr] = useState('');
      const [lprTerm, setLprTerm] = useState('1y');
      const [lprMultiplierStr, setLprMultiplierStr] = useState('1');
      const [manualAnnualRate, setManualAnnualRate] = useState('');
      const [rateUnit, setRateUnit] = useState('year');
      const [rateStr, setRateStr] = useState('3.00');
      const [yearBasis, setYearBasis] = useState(365);

      const switchSubTab = next => {
        setSubTab(next);
        writeStorage(STORAGE_KEYS.legalSubTab, next);
        setCopyState('idle');
      };

      const copyText = async text => {
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          if (!mountedRef.current) return;
          setCopyState('ok');
        } catch {
          if (!mountedRef.current) return;
          setCopyState('error');
        }
        if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setCopyState('idle');
        }, 1500);
      };

      const litAmount = parseMoney(litAmountStr);
      const litRes = useMemo(() => {
        if (Number.isNaN(litAmount)) return null;
        return calcLitigationFees({
          caseType,
          amount: litAmount,
          halfAccept,
          includeAccept,
          includePreservation,
          includeExecution,
          includePaymentOrder,
        });
      }, [caseType, litAmount, halfAccept, includeAccept, includePreservation, includeExecution, includePaymentOrder]);

      const arbAmount = parseMoney(arbAmountStr);
      const arbRes = useMemo(() => {
        if (Number.isNaN(arbAmount)) return null;
        return calcArbitrationFees({ amount: arbAmount, handlingRatio });
      }, [arbAmount, handlingRatio]);

      const principal = parseMoney(principalStr);
      const days = useMemo(() => parseNonNegativeNumber(daysStr, { integer: true }), [daysStr]);
      const rate = useMemo(() => parseNonNegativeNumber(rateStr), [rateStr]);
      const lprMultiplier = useMemo(() => {
        const parsed = Number(lprMultiplierStr);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN;
      }, [lprMultiplierStr]);

      const interestInputError = useMemo(() => {
        if (Number.isNaN(principal)) return '请输入有效本金';
        if (Number.isNaN(days)) return '请输入有效的非负计息天数';
        if (interestMode === 'general' && Number.isNaN(rate)) return '请输入有效的非负利率数值';
        return '';
      }, [interestMode, principal, days, rate]);

      const dateOrderError = useMemo(() => {
        if (!startDate || !endDate) return '';
        const s = toUtcDayNumber(startDate);
        const e = toUtcDayNumber(endDate);
        return (!Number.isNaN(s) && !Number.isNaN(e) && e < s) ? '截止日期不能早于起算日期' : '';
      }, [startDate, endDate]);

      const lprRes = useMemo(() => {
        if (interestMode !== 'lpr') return null;
        if (Number.isNaN(principal)) return { ok: false, error: '请输入有效本金' };
        return calcSegmentedLprInterest({
          principal,
          startDate,
          endDate,
          lprTerm,
          multiplier: lprMultiplier,
          dayCountMethod,
          yearBasis,
          manualAnnualRate,
        });
      }, [interestMode, principal, startDate, endDate, lprTerm, lprMultiplier, dayCountMethod, yearBasis, manualAnnualRate]);

      const intRes = useMemo(() => {
        if (interestMode === 'lpr') return null;
        if (interestInputError) return null;
        return calcInterest({
          mode: interestMode,
          principal,
          days,
          rate,
          rateUnit,
          yearBasis,
        });
      }, [interestMode, interestInputError, principal, days, rate, rateUnit, yearBasis]);

      const syncDateDays = (nextStart, nextEnd, nextMethod = dayCountMethod) => {
        if (nextStart && nextEnd) {
          const s = toUtcDayNumber(nextStart);
          const e = toUtcDayNumber(nextEnd);
          if (!Number.isNaN(s) && !Number.isNaN(e) && e >= s) {
            setDaysStr(String(diffDays(nextStart, nextEnd, nextMethod)));
          } else {
            setDaysStr('');
          }
        }
      };

      const buildLitCopy = () => {
        if (!litRes) return '';
        const parts = [];
        if (includeAccept) parts.push(`受理费${halfAccept ? '(减半)' : ''} ${formatYuan(litRes.acceptFee)}`);
        if (includePreservation) parts.push(`保全费 ${formatYuan(litRes.preservationFee)}`);
        if (includeExecution) parts.push(`执行费 ${formatYuan(litRes.executionFee)}`);
        if (includePaymentOrder) parts.push(`支付令 ${formatYuan(litRes.paymentOrderFee)}`);
        return `标的 ${formatYuan(litAmount)}：${parts.join(' + ')}，合计 ${formatYuan(litRes.total)}`;
      };

      const buildArbCopy = () => {
        if (!arbRes) return '';
        const ratioText = handlingRatio > 0 ? ` + 处理费(${Math.round(handlingRatio * 100)}%) ${formatYuan(arbRes.handlingFee)}` : '';
        return `争议金额 ${formatYuan(arbAmount)}：受理费 ${formatYuan(arbRes.acceptFee)}${ratioText}，合计 ${formatYuan(arbRes.total)}`;
      };

      const buildIntCopy = () => {
        if (interestMode === 'lpr') {
          if (!lprRes?.ok) return '';
          const termLabel = lprTerm === '5y' ? '5年期以上LPR' : '1年期LPR';
          const methodLabel = dayCountMethod === 'both' ? '算头又算尾' : '算头不算尾';
          const rules = lprRes.uncovered
            ? `内置表起点以前按手填年利率，其余按${termLabel}档位的利率×${lprMultiplier}倍`
            : `按${termLabel}×${lprMultiplier}倍`;
          const lines = [
            `本金 ${formatYuan(principal)}，${startDate} 至 ${endDate}（${methodLabel}，共 ${lprRes.totalDays} 天），${rules}（${yearBasis}天/年）分段计算：`,
            ...lprRes.segments.map(
              seg => `  ${seg.start} 至 ${seg.end}（${seg.days}天，${seg.source} ${seg.rateLabel ?? (seg.rate * 100).toFixed(2)}%）：${formatYuan(seg.interest)}`
            ),
            `总利息 ${formatYuan(lprRes.interest)}，本息合计 ${formatYuan(lprRes.total)}`,
            ...(lprRes.afterCheckedThrough ? [LPR_AFTER_CHECK_NOTE] : []),
          ];
          return lines.join('\n');
        }
        if (!intRes) return '';
        if (interestMode === 'delay') {
          return `本金 ${formatYuan(principal)} × 日万分之1.75 × ${days}天 = 迟延履行利息 ${formatYuan(intRes.interest)}，本息合计 ${formatYuan(intRes.total)}`;
        }
        const unitLabel = rateUnit === 'year' ? `年利率${rate}%` : rateUnit === 'month' ? `月利率${rate}‰` : `日利率${rate}‱`;
        return `本金 ${formatYuan(principal)} × ${unitLabel} × ${days}天 = 利息 ${formatYuan(intRes.interest)}，本息合计 ${formatYuan(intRes.total)}`;
      };

      return h(
        'div',
        { className: 'dsh-ft-body', 'data-testid': 'dsh-ft-legal-pane' },
        h(
          'div',
          { className: 'dsh-ft-subtabs', role: 'tablist' },
          [
            { id: 'litigation', label: '诉讼费' },
            { id: 'arbitration', label: '仲裁费' },
            { id: 'interest', label: '利息' },
          ].map(item =>
            h('button', {
              key: item.id,
              type: 'button',
              role: 'tab',
              'aria-selected': subTab === item.id,
              className: 'dsh-ft-subtab',
              'data-active': subTab === item.id ? 'true' : 'false',
              onClick: () => switchSubTab(item.id),
            }, item.label)
          )
        ),

        subTab === 'litigation' && h(
          'div',
          { className: 'dsh-ft-form', 'data-testid': 'dsh-ft-litigation-form' },
          h('div', { className: 'dsh-ft-field-row' },
            h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '案件类型'),
              h('select', {
                className: 'dsh-ft-select',
                value: caseType,
                onChange: e => setCaseType(e.target.value),
                'aria-label': '案件类型',
              },
              h('option', { value: 'property' }, '财产案件'),
              h('option', { value: 'divorce' }, '离婚案件'),
              h('option', { value: 'personality' }, '人格权案件'),
              h('option', { value: 'ip' }, '知识产权案件'),
              h('option', { value: 'labor' }, '劳动争议(10元)'),
              h('option', { value: 'admin' }, '行政案件(50元)'),
              h('option', { value: 'jurisdiction' }, '管辖权异议(100元)'))
            ),
            h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '标的金额（元）'),
              h('input', {
                type: 'text',
                inputMode: 'decimal',
                className: 'dsh-ft-input',
                value: litAmountStr,
                onChange: e => setLitAmountStr(e.target.value),
                placeholder: '例如 100000',
                'aria-label': '诉讼标的金额',
              })
            )
          ),
          h('div', { className: 'dsh-ft-checks' },
            h('label', { className: 'dsh-ft-check' },
              h('input', { type: 'checkbox', checked: includeAccept, onChange: e => setIncludeAccept(e.target.checked) }),
              '案件受理费'
            ),
            h('label', { className: 'dsh-ft-check' },
              h('input', { type: 'checkbox', checked: halfAccept, onChange: e => setHalfAccept(e.target.checked) }),
              '减半(简易/调解)'
            ),
            h('label', { className: 'dsh-ft-check' },
              h('input', { type: 'checkbox', checked: includePreservation, onChange: e => setIncludePreservation(e.target.checked) }),
              '保全费(封顶5000)'
            ),
            h('label', { className: 'dsh-ft-check' },
              h('input', { type: 'checkbox', checked: includeExecution, onChange: e => setIncludeExecution(e.target.checked) }),
              '申请执行费'
            ),
            h('label', { className: 'dsh-ft-check' },
              h('input', { type: 'checkbox', checked: includePaymentOrder, onChange: e => setIncludePaymentOrder(e.target.checked) }),
              '支付令(1/3)'
            )
          ),
          litRes ? h(
            'div',
            { className: 'dsh-ft-result-card' },
            includeAccept && h('div', { className: 'dsh-ft-result-line' },
              h('span', null, halfAccept ? '受理费（减半）' : '案件受理费'),
              h('span', null, formatYuan(litRes.acceptFee))
            ),
            includePreservation && h('div', { className: 'dsh-ft-result-line' },
              h('span', null, '申请保全费'),
              h('span', null, formatYuan(litRes.preservationFee))
            ),
            includeExecution && h('div', { className: 'dsh-ft-result-line' },
              h('span', null, '申请执行费'),
              h('span', null, formatYuan(litRes.executionFee))
            ),
            includePaymentOrder && h('div', { className: 'dsh-ft-result-line' },
              h('span', null, '支付令申请费'),
              h('span', null, formatYuan(litRes.paymentOrderFee))
            ),
            h('div', { className: 'dsh-ft-result-total' },
              h('span', null, '诉讼费合计'),
              h('span', { className: 'dsh-ft-result-total-num', 'data-testid': 'dsh-ft-litigation-total' }, formatYuan(litRes.total))
            ),
            litRes.note && h('div', { className: 'dsh-ft-hint' }, litRes.note),
            h('div', { className: 'dsh-ft-btn-row', style: { justifyContent: 'flex-end' } },
              h('button', { type: 'button', className: 'dsh-ft-small-btn', onClick: () => setLitAmountStr('') }, '重置'),
              h('button', { type: 'button', className: 'dsh-ft-small-btn', onClick: () => copyText(buildLitCopy()) }, copyState === 'ok' ? '已复制 ✓' : copyState === 'error' ? '复制失败' : '复制明细')
            )
          ) : h('div', { className: 'dsh-ft-calc-error' }, '请输入有效金额'),
          h('div', { className: 'dsh-ft-hint' }, '依据国务院《诉讼费用交纳办法》测算，结果仅供参考。')
        ),

        subTab === 'arbitration' && h(
          'div',
          { className: 'dsh-ft-form', 'data-testid': 'dsh-ft-arbitration-form' },
          h('div', { className: 'dsh-ft-field' },
            h('label', { className: 'dsh-ft-label' }, '争议金额（元）'),
            h('input', {
              type: 'text',
              inputMode: 'decimal',
              className: 'dsh-ft-input',
              value: arbAmountStr,
              onChange: e => setArbAmountStr(e.target.value),
              placeholder: '例如 500000',
              'aria-label': '仲裁争议金额',
            })
          ),
          h('div', { className: 'dsh-ft-field' },
            h('label', { className: 'dsh-ft-label' }, '案件处理费估算比例'),
            h('select', {
              className: 'dsh-ft-select',
              value: String(handlingRatio),
              onChange: e => setHandlingRatio(Number(e.target.value)),
              'aria-label': '案件处理费比例',
            },
            h('option', { value: '0' }, '不计处理费（仅算受理费）'),
            h('option', { value: '0.3' }, '按受理费 30% 估算（常见）'),
            h('option', { value: '0.4' }, '按受理费 40% 估算'),
            h('option', { value: '0.5' }, '按受理费 50% 估算'))
          ),
          arbRes ? h(
            'div',
            { className: 'dsh-ft-result-card' },
            h('div', { className: 'dsh-ft-result-line' },
              h('span', null, '案件受理费'),
              h('span', null, formatYuan(arbRes.acceptFee))
            ),
            handlingRatio > 0 && h('div', { className: 'dsh-ft-result-line' },
              h('span', null, `案件处理费（${Math.round(handlingRatio * 100)}%）`),
              h('span', null, formatYuan(arbRes.handlingFee))
            ),
            h('div', { className: 'dsh-ft-result-total' },
              h('span', null, '仲裁费合计'),
              h('span', { className: 'dsh-ft-result-total-num', 'data-testid': 'dsh-ft-arbitration-total' }, formatYuan(arbRes.total))
            ),
            h('div', { className: 'dsh-ft-btn-row', style: { justifyContent: 'flex-end' } },
              h('button', { type: 'button', className: 'dsh-ft-small-btn', onClick: () => setArbAmountStr('') }, '重置'),
              h('button', { type: 'button', className: 'dsh-ft-small-btn', onClick: () => copyText(buildArbCopy()) }, copyState === 'ok' ? '已复制 ✓' : copyState === 'error' ? '复制失败' : '复制明细')
            )
          ) : h('div', { className: 'dsh-ft-calc-error' }, '请输入有效金额'),
          h('div', { className: 'dsh-ft-hint' }, '按国务院《仲裁委员会仲裁收费办法》基准测算；北仲、深国仲、贸仲等机构具体收费以立案通知为准。')
        ),

        subTab === 'interest' && h(
          'div',
          { className: 'dsh-ft-form', 'data-testid': 'dsh-ft-interest-form' },
          h('div', { className: 'dsh-ft-field-row' },
            h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '计息类型'),
              h('select', {
                className: 'dsh-ft-select',
                value: interestMode,
                onChange: e => setInterestMode(e.target.value),
                'aria-label': '计息类型',
              },
              h('option', { value: 'lpr' }, 'LPR 分段计息（推荐）'),
              h('option', { value: 'general' }, '固定利率 / 违约金'),
              h('option', { value: 'delay' }, '迟延履行(日万分之1.75)'))
            ),
            h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '本金（元）'),
              h('input', {
                type: 'text',
                inputMode: 'decimal',
                className: 'dsh-ft-input',
                value: principalStr,
                onChange: e => setPrincipalStr(e.target.value),
                placeholder: '例如 100000',
                'aria-label': '计息本金',
              })
            )
          ),
          h('div', { className: 'dsh-ft-field-row' },
            h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '起算日期'),
              h('input', {
                type: 'date',
                className: 'dsh-ft-input',
                value: startDate,
                onChange: e => {
                  setStartDate(e.target.value);
                  setManualAnnualRate('');
                  syncDateDays(e.target.value, endDate);
                },
                'aria-label': '起算日期',
              })
            ),
            h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '截止日期'),
              h('input', {
                type: 'date',
                className: 'dsh-ft-input',
                value: endDate,
                onChange: e => {
                  setEndDate(e.target.value);
                  setManualAnnualRate('');
                  syncDateDays(startDate, e.target.value);
                },
                'aria-label': '截止日期',
              })
            )
          ),
          h('div', { className: 'dsh-ft-field-row' },
            h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '天数计算方式'),
              h('select', {
                className: 'dsh-ft-select',
                value: dayCountMethod,
                onChange: e => {
                  const next = e.target.value;
                  setManualAnnualRate('');
                  setDayCountMethod(next);
                  syncDateDays(startDate, endDate, next);
                },
                'aria-label': '天数计算方式',
              },
              h('option', { value: 'one' }, '算头不算尾（常规）'),
              h('option', { value: 'both' }, '算头又算尾（含两头）'))
            ),
            interestMode === 'lpr' ? h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '全年计息基数'),
              h('select', {
                className: 'dsh-ft-select',
                value: String(yearBasis),
                onChange: e => setYearBasis(Number(e.target.value)),
                'aria-label': '全年计息基数',
              },
              h('option', { value: '365' }, '365 天/年（司法常用）'),
              h('option', { value: '360' }, '360 天/年（银行惯例）'))
            ) : h('div', { className: 'dsh-ft-field' },
              h('label', { className: 'dsh-ft-label' }, '计息天数'),
              h('input', {
                type: 'number',
                min: '0',
                className: 'dsh-ft-input',
                value: daysStr,
                onChange: e => setDaysStr(e.target.value),
                placeholder: '自动算或手填',
                'aria-label': '计息天数',
              })
            )
          ),

          interestMode === 'lpr' && h('div', { className: 'dsh-ft-field' },
            h('div', { className: 'dsh-ft-field-row' },
              h('div', { className: 'dsh-ft-field' },
                h('label', { className: 'dsh-ft-label' }, 'LPR 档位'),
                h('select', {
                  className: 'dsh-ft-select',
                  value: lprTerm,
                  onChange: e => setLprTerm(e.target.value),
                  'aria-label': 'LPR档位',
                },
                h('option', { value: '1y' }, '1年期 LPR'),
                h('option', { value: '5y' }, '5年期以上 LPR'))
              ),
              h('div', { className: 'dsh-ft-field' },
                h('label', { className: 'dsh-ft-label' }, '利率倍率'),
                h('input', {
                  type: 'text',
                  inputMode: 'decimal',
                  className: 'dsh-ft-input',
                  value: lprMultiplierStr,
                  onChange: e => setLprMultiplierStr(e.target.value),
                  placeholder: '例如 1 或 1.5',
                  'aria-label': '利率倍率',
                })
              )
            ),
            h('div', { className: 'dsh-ft-quick-pills', style: { marginTop: '4px' } },
              ['1', '1.3', '1.5', '4'].map(m =>
                h('button', {
                  key: m,
                  type: 'button',
                  className: 'dsh-ft-pill',
                  onClick: () => setLprMultiplierStr(m),
                }, `${m}倍`)
              )
            )
          ),

          interestMode === 'lpr' && lprRes?.uncovered &&
            h('label', { className: 'dsh-ft-field' },
              h('span', { className: 'dsh-ft-label' }, `${lprRes.uncovered.start} 至 ${lprRes.uncovered.end} 的适用年利率（%）`),
              h('input', {
                type: 'text', inputMode: 'decimal', className: 'dsh-ft-input',
                value: manualAnnualRate,
                onChange: e => setManualAnnualRate(e.target.value),
              })
            ),
          interestMode === 'lpr' && h('div', { className: 'dsh-ft-hint' },
            `内置起点 ${PBOC_BENCHMARK_HISTORY[0].date}，LPR 已核验至 ${LPR_CHECKED_THROUGH}。 `,
            h('a', { href: LPR_HISTORY_URL, target: '_blank', rel: 'noopener noreferrer' }, 'LPR 官方数据')
          ),
          interestMode === 'lpr' && lprRes?.afterCheckedThrough &&
            h('div', { className: 'dsh-ft-hint' }, LPR_AFTER_CHECK_NOTE),

          interestMode === 'general' && h('div', { className: 'dsh-ft-field' },
            h('div', { className: 'dsh-ft-field-row' },
              h('div', { className: 'dsh-ft-field' },
                h('label', { className: 'dsh-ft-label' }, '利率单位'),
                h('select', {
                  className: 'dsh-ft-select',
                  value: rateUnit,
                  onChange: e => setRateUnit(e.target.value),
                  'aria-label': '利率单位',
                },
                h('option', { value: 'year' }, '年利率（%）'),
                h('option', { value: 'month' }, '月利率（‰）'),
                h('option', { value: 'day' }, '日利率（‱ 万分之）'))
              ),
              h('div', { className: 'dsh-ft-field' },
                h('label', { className: 'dsh-ft-label' }, '利率数值'),
                h('input', {
                  type: 'text',
                  inputMode: 'decimal',
                  className: 'dsh-ft-input',
                  value: rateStr,
                  onChange: e => setRateStr(e.target.value),
                  placeholder: '例如 3.00',
                  'aria-label': '利率数值',
                })
              )
            ),
            rateUnit === 'year' && h('div', { className: 'dsh-ft-field', style: { marginTop: '6px' } },
              h('label', { className: 'dsh-ft-label' }, '全年计息基数'),
              h('select', {
                className: 'dsh-ft-select',
                value: String(yearBasis),
                onChange: e => setYearBasis(Number(e.target.value)),
                'aria-label': '全年计息基数',
              },
              h('option', { value: '365' }, '365 天/年（司法常用）'),
              h('option', { value: '360' }, '360 天/年（银行惯例）'))
            ),
            h('div', { className: 'dsh-ft-quick-pills', style: { marginTop: '4px' } },
              [
                { label: '1年LPR 3.0%', val: '3.00' },
                { label: '5年LPR 3.5%', val: '3.50' },
                { label: '4倍LPR 12%', val: '12.00' },
              ].map(p =>
                h('button', {
                  key: p.label,
                  type: 'button',
                  className: 'dsh-ft-pill',
                  onClick: () => {
                    setRateUnit('year');
                    setRateStr(p.val);
                  },
                }, p.label)
              )
            )
          ),

          dateOrderError && h('div', { className: 'dsh-ft-calc-error', role: 'alert' }, dateOrderError),

          interestMode === 'lpr'
            ? (lprRes?.ok
              ? h(
                'div',
                { className: 'dsh-ft-result-card' },
                h('div', { className: 'dsh-ft-result-line' },
                  h('span', null, `总计息天数（${lprRes.segments.length} 段）`),
                  h('span', { 'data-testid': 'dsh-ft-lpr-days' }, `${lprRes.totalDays} 天`)
                ),
                h('div', { className: 'dsh-ft-result-line' },
                  h('span', null, '利息总额'),
                  h('span', { style: { fontWeight: 600 }, 'data-testid': 'dsh-ft-interest-amount' }, formatYuan(lprRes.interest))
                ),
                h('div', { className: 'dsh-ft-result-total' },
                  h('span', null, '本息合计'),
                  h('span', { className: 'dsh-ft-result-total-num', 'data-testid': 'dsh-ft-interest-total' }, formatYuan(lprRes.total))
                ),
                lprRes.segments.length > 0 && h(
                  'div',
                  { className: 'dsh-ft-segments', 'data-testid': 'dsh-ft-lpr-segments' },
                  lprRes.segments.map((seg, idx) =>
                    h('div', { key: `${seg.start}-${idx}`, className: 'dsh-ft-seg-row' },
                      h('span', null, `${seg.start}~${seg.end} (${seg.days}天)`),
                      h('span', null, `${seg.rateLabel === undefined ? '' : '手填 '}${seg.rateLabel ?? (seg.rate * 100).toFixed(2)}% · ${formatYuan(seg.interest)}`)
                    )
                  )
                ),
                h('div', { className: 'dsh-ft-btn-row', style: { justifyContent: 'flex-end' } },
                  h('button', {
                    type: 'button',
                    className: 'dsh-ft-small-btn',
                    onClick: () => {
                      setPrincipalStr('');
                      setStartDate('');
                      setEndDate('');
                      setDaysStr('');
                      setManualAnnualRate('');
                    },
                  }, '重置'),
                  h('button', { type: 'button', className: 'dsh-ft-small-btn', onClick: () => copyText(buildIntCopy()) }, copyState === 'ok' ? '已复制 ✓' : copyState === 'error' ? '复制失败' : '复制明细')
                )
              )
              : (lprRes?.error
                ? h('div', { className: 'dsh-ft-calc-error', role: 'alert' }, lprRes.error)
                : h('div', { className: 'dsh-ft-hint' }, '填写本金及起止日期，自动按 LPR 历史节点分段计算（2019-08-20 前自动衔接央行贷款基准利率）。')))
            : (intRes ? h(
              'div',
              { className: 'dsh-ft-result-card' },
              h('div', { className: 'dsh-ft-result-line' },
                h('span', null, '利息金额'),
                h('span', { style: { fontWeight: 600 }, 'data-testid': 'dsh-ft-interest-amount' }, formatYuan(intRes.interest))
              ),
              h('div', { className: 'dsh-ft-result-total' },
                h('span', null, '本息合计'),
                h('span', { className: 'dsh-ft-result-total-num', 'data-testid': 'dsh-ft-interest-total' }, formatYuan(intRes.total))
              ),
              h('div', { className: 'dsh-ft-btn-row', style: { justifyContent: 'flex-end' } },
                h('button', {
                  type: 'button',
                  className: 'dsh-ft-small-btn',
                  onClick: () => {
                    setPrincipalStr('');
                    setStartDate('');
                    setEndDate('');
                    setDaysStr('');
                  },
                }, '重置'),
                h('button', { type: 'button', className: 'dsh-ft-small-btn', onClick: () => copyText(buildIntCopy()) }, copyState === 'ok' ? '已复制 ✓' : copyState === 'error' ? '复制失败' : '复制算式')
              )
            ) : h('div', { className: 'dsh-ft-calc-error', role: 'alert' }, interestInputError || '请输入有效本金'))
        )
      );
    }

    const TOOL_TABS = [
      { id: 'memo', label: '备忘', icon: MemoIcon, pane: MemoPane },
      { id: 'calc', label: '计算', icon: CalcIcon, pane: CalculatorPane },
      { id: 'legal', label: '法务', icon: ScaleIcon, pane: LegalCalcPane },
    ];
    const ALL_TOOL_TABS = TOOL_TABS.map(tab => tab.id);

    function FloatingToolsOverlay({ openTodo: onOpenTodo, enabledTabs = ALL_TOOL_TABS, showTodo = true } = {}) {
      const visible = enabledTabs.length > 0 || showTodo;
      const [activeTab, setActiveTab] = useState(() => {
        const saved = readStorage(STORAGE_KEYS.tab, 'memo');
        return ALL_TOOL_TABS.includes(saved) ? saved : 'memo';
      });
      const [pinned, setPinned] = useState(() => readStorage(STORAGE_KEYS.pinned, 'false') === 'true');
      const [hovered, setHovered] = useState(false);
      const [focused, setFocused] = useState(false);
      const leaveTimerRef = useRef(null);
      const suppressUntilRef = useRef(0);
      const rootRef = useRef(null);

      useEffect(() => {
        function saveHiddenMemo() {
          if (document.visibilityState === 'hidden' && memoBuffer.snapshot().dirty) void memoBuffer.save();
        }
        window.addEventListener('beforeunload', guardUnsavedMemo);
        document.addEventListener('visibilitychange', saveHiddenMemo);
        return () => {
          window.removeEventListener('beforeunload', guardUnsavedMemo);
          document.removeEventListener('visibilitychange', saveHiddenMemo);
        };
      }, []);

      useEffect(() => {
        if (!visible || document.getElementById(STYLE_ID)) return;
        const styleEl = document.createElement('style');
        styleEl.id = STYLE_ID;
        styleEl.textContent = CSS_TEXT;
        document.head.appendChild(styleEl);
        return () => {
          styleEl.remove();
        };
      }, [visible]);

      const tabs = TOOL_TABS.filter(tab => enabledTabs.includes(tab.id));
      const selectedTab = tabs.find(tab => tab.id === activeTab) ?? tabs[0];
      const isOpen = Boolean(selectedTab) && (hovered || pinned || focused);

      const selectTab = next => {
        setActiveTab(next);
        writeStorage(STORAGE_KEYS.tab, next);
      };

      const togglePin = () => {
        setPinned(prev => {
          const next = !prev;
          writeStorage(STORAGE_KEYS.pinned, String(next));
          return next;
        });
      };

      const handleMouseEnter = () => {
        if (Date.now() < suppressUntilRef.current) return;
        if (leaveTimerRef.current) {
          clearTimeout(leaveTimerRef.current);
          leaveTimerRef.current = null;
        }
        setHovered(true);
      };

      const handleMouseLeave = () => {
        if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
        leaveTimerRef.current = setTimeout(() => {
          setHovered(false);
          leaveTimerRef.current = null;
        }, 260);
      };

      const handleCollapse = () => {
        suppressUntilRef.current = Date.now() + 420;
        if (leaveTimerRef.current) {
          clearTimeout(leaveTimerRef.current);
          leaveTimerRef.current = null;
        }
        setPinned(false);
        writeStorage(STORAGE_KEYS.pinned, 'false');
        setHovered(false);
        setFocused(false);
        const active = document.activeElement;
        if (active && rootRef.current && rootRef.current.contains(active) && typeof active.blur === 'function') {
          active.blur();
        }
      };

      useEffect(() => () => {
        if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
      }, []);

      if (!visible) return null;

      return h(
        'div',
        {
          ref: rootRef,
          className: 'dsh-ft-root',
          'data-dsh-floating-tools': '',
          onMouseLeave: handleMouseLeave,
          onFocusCapture: e => {
            setFocused(!e.target.closest('[data-testid="dsh-ft-todo"]'));
          },
          onBlurCapture: e => {
            if (!rootRef.current || !rootRef.current.contains(e.relatedTarget)) {
              setFocused(false);
            }
          },
        },
        h(
          'div',
          {
            className: 'dsh-ft-dock',
            'data-testid': 'dsh-ft-dock',
          },
          selectedTab && h('button', {
            type: 'button',
            className: 'dsh-ft-dock-btn',
            'aria-label': '打开小工具',
            'aria-expanded': isOpen,
            title: '小工具：' + tabs.map(tab => tab.label).join('、'),
            onMouseEnter: handleMouseEnter,
            onClick: () => setHovered(true),
          }, h(CalcIcon), h('span', { className: 'dsh-ft-dock-label' }, '小工具')),
          showTodo && h('button', {
            type: 'button',
            className: 'dsh-ft-dock-btn',
            'data-testid': 'dsh-ft-todo',
            'aria-label': '打开工作待办 TODO',
            title: '打开工作待办 TODO',
            onMouseEnter: () => { if (!pinned) setHovered(false); },
            onClick: () => {
              const openTodo = onOpenTodo ?? window.__lawyerPluginLinks?.openTodo;
              if (typeof openTodo !== 'function') {
                window.alert('工作待办尚未就绪，请刷新页面后重试。');
                return;
              }
              handleCollapse();
              openTodo();
            },
          }, h('span', { 'aria-hidden': 'true', style: { fontSize: 20, lineHeight: 1 } }, '☑'),
          h('span', { className: 'dsh-ft-todo-label' }, 'TODO'))
        ),
        selectedTab && h(
          'aside',
          {
            className: 'dsh-ft-panel',
            onMouseEnter: handleMouseEnter,
            'data-open': isOpen ? 'true' : 'false',
            'data-testid': 'dsh-ft-panel',
            'aria-label': '右侧浮动工具箱',
          },
          h(
            'div',
            { className: 'dsh-ft-header' },
            h(
              'div',
              { className: 'dsh-ft-tabs', role: 'tablist' },
              tabs.map(({ id, label, icon }) => h('button', {
                key: id,
                type: 'button',
                role: 'tab',
                'aria-selected': selectedTab.id === id,
                className: 'dsh-ft-tab',
                'data-active': selectedTab.id === id ? 'true' : 'false',
                onClick: () => selectTab(id),
              }, h(icon), label))
            ),
            h(
              'div',
              { className: 'dsh-ft-header-actions' },
              h('button', {
                type: 'button',
                className: 'dsh-ft-icon-btn',
                'data-active': pinned ? 'true' : 'false',
                'aria-pressed': pinned,
                title: pinned ? '取消固定（鼠标移开后自动收起）' : '固定展开',
                onClick: togglePin,
              }, pinned ? '已固定' : '固定'),
              h('button', {
                type: 'button',
                className: 'dsh-ft-icon-btn',
                title: '收起到右侧边缘',
                'aria-label': '收起',
                onClick: handleCollapse,
              }, '收起')
            )
          ),
          h(selectedTab.pane)
        )
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-floating-tools.overlay',
          order: 96,
        }, FloatingToolsOverlay));
      },
      __test__: {
        createMemoBuffer,
        guardUnsavedMemo,
        parseNonNegativeNumber,
        evaluateExpression,
        formatDisplayNumber,
        smartParenToken,
        calcLitigationFees,
        calcArbitrationFees,
        diffDays,
        calcInterest,
        calcSegmentedLprInterest,
        PBOC_BENCHMARK_HISTORY,
        LPR_HISTORY,
      },
    };
  },
});
