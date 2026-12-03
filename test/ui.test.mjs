import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { memoryStorage, mountTools, textOf } from './ui-harness.mjs';

const source = process.env.DSH_FLOATING_TEST_SOURCE && readFileSync(process.env.DSH_FLOATING_TEST_SOURCE, 'utf8');
const mount = options => mountTools({ ...options, source });
function click(ui, label) { const result = ui.button(label).props.onClick(); ui.render(); return result; }
function change(ui, label, value) { ui.byLabel(label).props.onChange({ target: { value } }); ui.render(); }
const value = (ui, id) => textOf(ui.find(node => node.props['data-testid'] === id));

test('calculator results can be reused across scientific notation and copied without formatting', async () => {
  const ui = mount();
  try {
    click(ui, '计算');
    for (const exponent of [-100, -21, -9, 21, 50, 100]) {
      const decimal = exponent < 0 ? '0.' + '0'.repeat(-exponent - 1) + '1' : '1' + '0'.repeat(exponent);
      change(ui, '计算式输入', decimal);
      click(ui, '='); click(ui, '×'); click(ui, '2'); click(ui, '=');
      assert.equal(ui.all(node => node.props.role === 'alert').length, 0, `10^${exponent} must remain usable`);
      await click(ui, '复制结果');
      assert.equal(Number(ui.copied.at(-1)), 2 * 10 ** exponent);
      ui.tick(1500);
      click(ui, 'C');
    }
  } finally { ui.dispose(); }
});

test('calculator keys, errors, history deduplication and six-entry persistence retain their behavior', () => {
  const local = memoryStorage(), ui = mount({ local });
  try {
    click(ui, '计算');
    for (let n = 1; n <= 10; n++) {
      change(ui, '计算式输入', `${n}+1`);
      ui.byLabel('计算式输入').props.onKeyDown({ key: 'Enter', preventDefault() {} }); ui.render();
      assert.equal(value(ui, 'dsh-ft-calc-result'), String(n + 1));
    }
    assert.equal(ui.all(node => node.props.className === 'dsh-ft-history-item').length, 6);
    change(ui, '计算式输入', '10+1'); click(ui, '=');
    assert.equal(ui.all(node => node.props.className === 'dsh-ft-history-item').length, 6);
    change(ui, '计算式输入', '1/0'); click(ui, '=');
    assert.match(textOf(ui.tree), /除数不能为 0/);
    ui.byLabel('计算式输入').props.onKeyDown({ key: 'Escape', preventDefault() {} }); ui.render();
    click(ui, '7'); click(ui, '⌫'); click(ui, '( )'); click(ui, '2'); click(ui, '( )'); click(ui, '=');
    assert.equal(value(ui, 'dsh-ft-calc-result'), '2');
    assert.equal(JSON.parse(local.getItem('dsh.floating-tools.calc-history.v1')).length, 6);
  } finally { ui.dispose(); }
});

test('all panes expose clipboard failure, reset feedback, and discard completions after unmount', async () => {
  for (const pane of ['备忘', '计算', '法务']) {
    let finish;
    const local = memoryStorage(); local.setItem('dsh.floating-tools.memo.v1', 'synthetic memo');
    const ui = mount({ local, clipboard: () => new Promise((resolve, reject) => { finish = { resolve, reject }; }) });
    click(ui, pane);
    const idle = pane === '备忘' ? '复制' : pane === '计算' ? '复制结果' : '复制明细';
    const rejected = click(ui, idle); finish.reject(Error('denied')); await rejected; ui.render();
    assert.equal(ui.button('复制失败').type, 'button');
    ui.tick(pane === '备忘' ? 1600 : 1500);
    const pending = click(ui, idle);
    ui.dispose(); finish.resolve(); await pending;
    assert.equal(ui.unmountedUpdates, 0, pane);
    assert.equal(ui.pendingTimers, 0, pane);
    assert.equal(ui.window.listenerCount(), 0, pane);
    assert.equal(ui.document.listenerCount(), 0, pane);
  }
});

test('memo clear/undo and delayed saves retain text across pane unmounts without stale UI updates', async () => {
  const waiting = [], local = memoryStorage();
  local.setItem('dsh.floating-tools.memo.v1', 'before');
  const ui = mount({ local, locks: { request: (_name, task) => new Promise(resolve => waiting.push(() => resolve(task()))) } });
  try {
    change(ui, '临时备忘录', 'after');
    click(ui, '清空'); click(ui, '撤销清空');
    assert.equal(ui.byLabel('临时备忘录').props.value, 'after');
    click(ui, '计算');
    while (waiting.length) waiting.shift()();
    await ui.settle();
    assert.equal(ui.unmountedUpdates, 0);
    click(ui, '备忘');
    assert.equal(ui.byLabel('临时备忘录').props.value, 'after');
    assert.equal(local.getItem('dsh.floating-tools.memo.v1'), 'after');
  } finally { ui.dispose(); }
});

test('tool preferences, TODO navigation, pinning, hover delay and style lifetime cover every visibility combination', () => {
  for (let mask = 0; mask < 8; mask++) for (const showTodo of [false, true]) {
    let opened = 0;
    const ui = mount(), enabledTabs = ['memo', 'calc', 'legal'].filter((_id, i) => mask & (1 << i));
    try {
      ui.render({ enabledTabs, showTodo, openTodo: () => opened++ });
      assert.equal(ui.all(node => node.props['aria-label'] === '打开小工具').length, Number(mask !== 0));
      assert.equal(ui.all(node => node.props['data-testid'] === 'dsh-ft-todo').length, Number(showTodo));
      if (mask) {
        ui.byLabel('打开小工具').props.onMouseEnter(); ui.render();
        assert.equal(ui.byLabel('打开小工具').props['aria-expanded'], true);
        ui.tree.props.onMouseLeave(); ui.tick(259);
        assert.equal(ui.byLabel('打开小工具').props['aria-expanded'], true);
        ui.tick(1); assert.equal(ui.byLabel('打开小工具').props['aria-expanded'], false);
        click(ui, '固定');
        assert.equal(ui.byLabel('打开小工具').props['aria-expanded'], true);
        click(ui, '收起');
        assert.equal(ui.byLabel('打开小工具').props['aria-expanded'], false);
        assert.ok(ui.document.getElementById('dsh-floating-tools-styles'));
      }
      if (showTodo) { ui.byLabel('打开工作待办 TODO').props.onClick(); ui.render(); assert.equal(opened, 1); }
      ui.render({ enabledTabs: [], showTodo: false });
      assert.equal(ui.tree, null);
      assert.equal(ui.document.getElementById('dsh-floating-tools-styles'), undefined);
    } finally { ui.dispose(); }
  }
});

test('legal controls preserve fee totals, date counting, rate units, resets and copied details', async () => {
  const ui = mount();
  try {
    click(ui, '法务'); change(ui, '诉讼标的金额', '100000');
    assert.equal(value(ui, 'dsh-ft-litigation-total'), '2,300 元');
    await click(ui, '复制明细'); assert.match(ui.copied.at(-1), /合计 2,300 元/);
    click(ui, '仲裁费'); change(ui, '仲裁争议金额', '100000'); change(ui, '案件处理费比例', '0.4');
    assert.equal(value(ui, 'dsh-ft-arbitration-total'), '6,370 元');
    click(ui, '利息'); change(ui, '计息本金', '100000');
    change(ui, '起算日期', '2026-01-01'); change(ui, '截止日期', '2026-02-01');
    assert.equal(value(ui, 'dsh-ft-lpr-days'), '31 天');
    change(ui, '天数计算方式', 'both');
    assert.equal(value(ui, 'dsh-ft-lpr-days'), '32 天');
    change(ui, '计息类型', 'general'); change(ui, '利率数值', '3'); change(ui, '计息天数', '30');
    assert.equal(value(ui, 'dsh-ft-interest-amount'), '246.58 元');
    change(ui, '利率单位', 'month'); assert.equal(value(ui, 'dsh-ft-interest-amount'), '300 元');
    change(ui, '利率单位', 'day'); assert.equal(value(ui, 'dsh-ft-interest-amount'), '900 元');
    change(ui, '计息类型', 'delay'); assert.equal(value(ui, 'dsh-ft-interest-amount'), '525 元');
    await click(ui, '复制算式'); assert.match(ui.copied.at(-1), /日万分之1.75 × 30天/);
    click(ui, '重置'); assert.equal(ui.byLabel('计息本金').props.value, '');
  } finally { ui.dispose(); }
});

test('a reversed LPR interval reports its validation error once', () => {
  const ui = mount();
  try {
    click(ui, '法务'); click(ui, '利息');
    change(ui, '计息本金', '100000');
    change(ui, '起算日期', '2026-03-01'); change(ui, '截止日期', '2026-02-01');
    const messages = ui.all(node => node.props.role === 'alert').map(textOf);
    assert.deepEqual(messages, ['截止日期不能早于起算日期']);
    change(ui, '计息本金', 'bad');
    assert.deepEqual(ui.all(node => node.props.role === 'alert').map(textOf), ['截止日期不能早于起算日期', '请输入有效本金']);
  } finally { ui.dispose(); }
});

test('copy feedback belongs to the latest attempt and is reset when changing legal forms', async () => {
  for (const pane of ['备忘', '计算', '法务']) {
    const waiting = [], local = memoryStorage();
    local.setItem('dsh.floating-tools.memo.v1', 'memo');
    const ui = mount({ local, clipboard: () => new Promise((resolve, reject) => waiting.push({ resolve, reject })) });
    try {
      click(ui, pane);
      const label = pane === '备忘' ? '复制' : pane === '计算' ? '复制结果' : '复制明细';
      const older = click(ui, label), newer = click(ui, label);
      waiting[1].resolve(); await newer; ui.render();
      waiting[0].reject(Error('older failure')); await older; ui.render();
      assert.equal(ui.button('已复制 ✓').type, 'button', pane);
      if (pane === '法务') {
        const pending = click(ui, '已复制 ✓');
        click(ui, '仲裁费');
        waiting[2].resolve(); await pending; ui.render();
        assert.equal(ui.button('复制明细').type, 'button');
        assert.equal(ui.pendingTimers, 0);
      }
    } finally { ui.dispose(); }
  }
});

test('memo storage events, conflict choices and quota retries exercise the actual controls', async () => {
  const backing = memoryStorage(); backing.setItem('dsh.floating-tools.memo.v1', 'base');
  let deny = true;
  const local = { ...backing, setItem(key, text) { if (deny) throw Error('quota'); backing.setItem(key, text); } };
  const ui = mount({ local });
  try {
    change(ui, '临时备忘录', 'my draft'); await ui.settle();
    assert.equal(ui.button('重试保存').type, 'button');
    backing.setItem('dsh.floating-tools.memo.v1', 'other draft');
    await ui.window.dispatch('storage', { key: 'dsh.floating-tools.memo.v1' }); ui.render();
    assert.equal(ui.byLabel('临时备忘录').props.value, 'my draft');
    click(ui, '采用已保存版');
    assert.equal(ui.byLabel('临时备忘录').props.value, 'other draft');
    click(ui, '恢复草稿'); await ui.settle();
    assert.equal(backing.getItem('dsh.floating-tools.memo.v1'), 'other draft');
    deny = false;
    await click(ui, '保存此稿'); await ui.settle();
    assert.equal(backing.getItem('dsh.floating-tools.memo.v1'), 'my draft');
    deny = true;
    change(ui, '临时备忘录', 'retry draft'); await ui.settle();
    deny = false; await click(ui, '重试保存'); await ui.settle();
    assert.equal(backing.getItem('dsh.floating-tools.memo.v1'), 'retry draft');
  } finally { ui.dispose(); }
});

test('a storage-event save completing after pane removal cannot update the unmounted view', async () => {
  const waiting = [], ui = mount({ locks: { request: (_key, task) => new Promise(resolve => waiting.push(() => resolve(task()))) } });
  try {
    change(ui, '临时备忘录', 'pending draft');
    const event = ui.window.dispatch('storage', { key: 'dsh.floating-tools.memo.v1' });
    click(ui, '计算');
    while (waiting.length) waiting.shift()();
    await event; await ui.settle();
    assert.equal(ui.unmountedUpdates, 0);
    assert.equal(ui.local.getItem('dsh.floating-tools.memo.v1'), 'pending draft');
  } finally { ui.dispose(); }
});

test('LPR details preserve manual interval rates, multipliers, coverage notes and reset behavior', async () => {
  const ui = mount();
  try {
    click(ui, '法务'); click(ui, '利息');
    change(ui, '计息本金', '365000'); change(ui, '起算日期', '2006-08-18'); change(ui, '截止日期', '2006-08-20');
    change(ui, '天数计算方式', 'both'); change(ui, '利率倍率', '2');
    const manual = ui.find(node => node.type === 'input' && node.props.type === 'text' && !node.props['aria-label']);
    manual.props.onChange({ target: { value: '5.125' } }); ui.render();
    assert.equal(value(ui, 'dsh-ft-interest-amount'), '296.05 元');
    await click(ui, '复制明细'); ui.tick(1500);
    assert.match(ui.copied.at(-1), /手填年利率 5.125%）：51.25 元/);
    assert.match(ui.copied.at(-1), /利率×2倍/);
    change(ui, '起算日期', '2026-11-28'); change(ui, '截止日期', '2026-11-29');
    await click(ui, '复制明细');
    assert.match(ui.copied.at(-1), /晚于 2026-11-28 的日期暂按最近公布的利率测算/);
    click(ui, '重置');
    assert.equal(ui.byLabel('起算日期').props.value, '');
    assert.equal(ui.byLabel('截止日期').props.value, '');
    assert.equal(ui.byLabel('计息本金').props.value, '');
  } finally { ui.dispose(); }
});
