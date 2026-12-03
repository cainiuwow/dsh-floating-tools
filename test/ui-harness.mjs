import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

export function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    dispatch: async (type, event = {}) => {
      for (const fn of listeners.get(type) ?? []) await fn(event);
    },
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

export function textOf(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node !== 'object') return String(node);
  return node.children.map(textOf).join('');
}

// A deterministic hook host for the real registered overlay. Storage, timers,
// clipboard, and events are synthetic; this does not stand in for browser layout.
export function mountTools({ source, local = memoryStorage(), session = memoryStorage(), locks, clipboard } = {}) {
  const timers = new Map(), instances = new Map(), styles = new Map(), copied = [];
  let now = 0, timerId = 0, current, rootComponent, tree, props = {}, dirty = true, unmountedUpdates = 0;
  let seen, effects;
  const window = eventTarget();
  window.__ModuleLoader__ = { load: entry => { window.entry = entry; } };
  window.alert = message => { window.lastAlert = message; };
  const document = Object.assign(eventTarget(), {
    visibilityState: 'visible', activeElement: null,
    getElementById: id => styles.get(id),
    createElement: () => ({ remove() { styles.delete(this.id); } }),
    head: { appendChild: style => styles.set(style.id, style) },
  });
  const equalDeps = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  function hook(initial) {
    const index = current.cursor++;
    if (!(index in current.hooks)) current.hooks[index] = initial();
    return current.hooks[index];
  }
  const react = {
    createElement: (type, attrs, ...children) => ({ type, props: attrs ?? {}, children: children.flat(Infinity) }),
    useState(initial) {
      const owner = current, state = hook(() => ({ value: typeof initial === 'function' ? initial() : initial }));
      return [state.value, update => {
        if (!owner.mounted) { unmountedUpdates++; return; }
        const value = typeof update === 'function' ? update(state.value) : update;
        if (!Object.is(value, state.value)) { state.value = value; dirty = true; }
      }];
    },
    useRef: initial => hook(() => ({ current: initial })),
    useMemo(factory, deps) {
      const memo = hook(() => ({}));
      if (!equalDeps(memo.deps, deps)) { memo.value = factory(); memo.deps = deps; }
      return memo.value;
    },
    useCallback: (fn, deps) => react.useMemo(() => fn, deps),
    useEffect(fn, deps) {
      const effect = hook(() => ({}));
      if (!equalDeps(effect.deps, deps)) {
        effect.deps = deps;
        effects.push(() => { effect.cleanup?.(); effect.cleanup = fn(); });
      }
    },
  };
  const clearTimeout = id => timers.delete(id);
  const setTimeout = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, time: now + delay }); return id; };
  const env = { window, document, localStorage: local, sessionStorage: session,
    navigator: { locks, clipboard: { writeText: clipboard ?? (async text => { copied.push(text); }) } },
    setTimeout, clearTimeout, Date: class extends Date { static now() { return now; } },
  };
  runInNewContext(source ?? readFileSync(new URL('../client.js', import.meta.url), 'utf8'), env);
  const plugin = window.entry.factory(id => { assert.equal(id, 'react'); return react; });
  plugin.apply({ slots: {
    inject: (_name, setup) => setup(),
    register: (_spec, component) => { rootComponent = component; },
  } });
  assert.equal(typeof rootComponent, 'function');

  function resolve(node, path) {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node !== 'object') return node;
    if (typeof node.type === 'function') {
      const key = path + ':' + node.type.name;
      let instance = instances.get(key);
      if (!instance) { instance = { hooks: [], mounted: true }; instances.set(key, instance); }
      seen.add(key);
      current = instance; instance.cursor = 0;
      const output = node.type({ ...node.props, children: node.children });
      current = undefined;
      return resolve(output, path + '/render');
    }
    const resolved = { ...node, children: node.children.map((child, i) => resolve(child, path + '/' + i)).filter(child => child !== null && child !== '') };
    if (resolved.props.ref) resolved.props.ref.current = { contains: target => target === resolved, blur() {} };
    return resolved;
  }
  function unmount(instance) {
    instance.mounted = false;
    for (const item of instance.hooks) item.cleanup?.();
  }
  function render(nextProps = props) {
    props = nextProps;
    // Effects may legitimately synchronize state once after a render.
    for (let pass = 0; pass < 20; pass++) {
      dirty = false; seen = new Set(); effects = [];
      tree = resolve({ type: rootComponent, props, children: [] }, 'root');
      for (const [key, instance] of instances) {
        if (!seen.has(key)) { unmount(instance); instances.delete(key); }
      }
      for (const effect of effects) effect();
      if (!dirty) return tree;
    }
    throw Error('render did not settle');
  }
  function all(predicate, node = tree) {
    if (node == null || typeof node !== 'object') return [];
    return [...(predicate(node) ? [node] : []), ...node.children.flatMap(child => all(predicate, child))];
  }
  const find = predicate => {
    const found = all(predicate);
    assert.equal(found.length, 1, 'expected one matching rendered control');
    return found[0];
  };
  render();
  return {
    render, all, find, local, session, window, document, copied, plugin,
    byLabel: label => find(node => node.props['aria-label'] === label),
    button: label => find(node => node.type === 'button' && textOf(node) === label),
    get tree() { return tree; },
    get pendingTimers() { return timers.size; },
    get unmountedUpdates() { return unmountedUpdates; },
    async settle() { await new Promise(resolve => setImmediate(resolve)); render(); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.time <= end).sort((a, b) => a[1].time - b[1].time)[0];
        if (!next) break;
        now = next[1].time; timers.delete(next[0]); next[1].fn();
      }
      now = end; render();
    },
    dispose() { for (const instance of instances.values()) unmount(instance); instances.clear(); },
  };
}

export function snapshot(tree) {
  if (tree == null || typeof tree !== 'object') return tree;
  const props = Object.fromEntries(Object.entries(tree.props).filter(([key, value]) =>
    key !== 'ref' && key !== 'key' && value !== undefined && typeof value !== 'function'));
  // Strip VM prototypes so actual old and current render trees can be compared.
  return JSON.parse(JSON.stringify({ type: tree.type, props, children: tree.children.map(snapshot) }));
}
