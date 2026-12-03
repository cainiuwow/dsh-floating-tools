import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export function loadClient(source = readFileSync(process.env.DSH_FLOATING_TEST_SOURCE || new URL('../client.js', import.meta.url), 'utf8'), DateClass = Date) {
  let entry;
  new Function('window', 'Date', source)({ __ModuleLoader__: { load(value) { entry = value; } } }, DateClass);
  assert.ok(entry, 'client should register with the module loader');
  const react = {
    createElement: () => null,
    useCallback: fn => fn,
    useEffect: () => {},
    useMemo: fn => fn(),
    useRef: current => ({ current }),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
  };
  return entry.factory(id => {
    assert.equal(id, 'react');
    return react;
  }).__test__;
}
