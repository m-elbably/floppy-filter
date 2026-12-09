import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
// src/ is CommonJS: load it with Node's require so tests and src share one module instance
const require = createRequire(import.meta.url);
const lodashSet = require('lodash/set');
const { filterAll, filterObject, filterObjects } = require('../src/index.js');
const { flatObject, flattenEntries, setPath } = require('../src/utils.js');
const objects = require('./data.js');

describe('Input validation', () => {
  it('throws TypeError when fields is not an array', () => {
    [undefined, null, '*', 1, {}].forEach((fields) => {
      expect(() => filterObject({ a: 1 }, fields)).to.throw(TypeError);
    });
  });

  it('throws TypeError when a field is not a string', () => {
    expect(() => filterObject({ a: 1 }, ['a', 1])).to.throw(TypeError);
    expect(() => filterObjects([{ a: 1 }], [null])).to.throw(TypeError);
  });

  it('returns null / primitives untouched without validating fields', () => {
    [null, undefined, 'str', 1, true].forEach((v) => {
      expect(filterObject(v, undefined)).to.equal(v);
    });
  });

  it('filterObjects returns non-arrays untouched', () => {
    expect(filterObjects(null, ['*'])).to.equal(null);
    expect(filterObjects('x', ['*'])).to.equal('x');
  });

  it('filterObjects keeps primitive and null items as they are', () => {
    expect(filterObjects([1, null, { a: 1, b: 2 }], ['a'])).to.deep.equal([1, null, { a: 1 }]);
  });

  it('does not validate fields for empty, sparse, or primitive batches', () => {
    expect(filterAll([])).to.deep.equal([]);
    const sparse = Array(3);
    sparse[0] = 1;
    sparse[2] = null;
    expect(filterAll(sparse)).toStrictEqual(sparse);
  });

  it('rejects sparse field lists when filtering an object', () => {
    expect(() => filterObject({ a: 1 }, Array(1))).to.throw(TypeError);
  });

  it('filterAll dispatches arrays, objects and primitives', () => {
    expect(filterAll([{ a: 1, b: 2 }], ['a'])).to.deep.equal([{ a: 1 }]);
    expect(filterAll({ a: 1, b: 2 }, ['b'])).to.deep.equal({ b: 2 });
    expect(filterAll(5, ['a'])).to.equal(5);
  });

  it('empty fields allow nothing', () => {
    expect(
      filterObject(
        {
          get a() {
            throw new Error('unexpected traversal');
          }
        },
        []
      )
    ).to.deep.equal({});
  });
});

describe('Security', () => {
  afterEach(() => {
    expect({}.polluted).to.equal(undefined);
    expect(Object.prototype.polluted).to.equal(undefined);
  });

  it('does not pollute Object.prototype via "__proto__" keys', () => {
    const data = JSON.parse('{"__proto__":{"polluted":1},"a":{"__proto__":{"polluted":1},"b":1}}');
    expect(filterAll(data, ['*'])).to.deep.equal({ a: { b: 1 } });
    expect(filterAll(data, ['__proto__.polluted', 'a.**'])).to.deep.equal({ a: { b: 1 } });
  });

  it('does not pollute via "constructor.prototype" keys', () => {
    const data = JSON.parse('{"constructor":{"prototype":{"polluted":1}},"ok":1}');
    expect(filterAll(data, ['*'])).to.deep.equal({ ok: 1 });
  });

  it('does not pollute through arrays of objects', () => {
    const data = JSON.parse('[{"__proto__":{"polluted":1}},{"x":1}]');
    expect(filterAll(data, ['*'])).to.deep.equal([{}, { x: 1 }]);
  });

  it('result objects have a normal prototype', () => {
    const result = filterObject({ a: 1 }, ['*']);
    expect(Object.getPrototypeOf(result)).to.equal(Object.prototype);
  });

  it('negation still hides nested secrets under "*"', () => {
    const data = { user: { name: 'n', password: 'p', tokens: [{ value: 't' }] } };
    expect(filterObject(data, ['*', '!user.password', '!user.tokens.**'])).to.deep.equal({
      user: { name: 'n' }
    });
  });

  it('a non-matching field does not leak siblings', () => {
    expect(filterObject({ secret: 1, a: 1 }, ['a'])).to.deep.equal({ a: 1 });
  });
});

describe('Cycles and special values', () => {
  it('drops circular references instead of overflowing the stack', () => {
    const a = { id: 1, child: { name: 'c' } };
    a.child.parent = a;
    a.self = a;
    expect(filterObject(a, ['*'])).to.deep.equal({ id: 1, child: { name: 'c' } });
  });

  it('drops cycles through arrays', () => {
    const a = { list: [] };
    a.list.push(a, 1);
    expect(filterObject(a, ['*'])).to.deep.equal({ list: [undefined, 1] });
  });

  it('still flattens shared (non-circular) references', () => {
    const shared = { x: 1 };
    expect(filterObject({ a: shared, b: shared }, ['*'])).to.deep.equal({
      a: { x: 1 },
      b: { x: 1 }
    });
  });

  it('filters Buffers and typed arrays by index', () => {
    const buf = Buffer.from('abc');
    const u8 = new Uint8Array([1, 2]);
    const out = filterObject({ buf, u8 }, ['*']);
    expect(out).to.deep.equal({ buf: [97, 98, 99], u8: [1, 2] });
    expect(filterObject({ buf, u8 }, ['buf.0', 'u8.0'])).to.deep.equal({ buf: [97], u8: [1] });
    expect(filterObject({ buf, u8 }, ['*', '!buf.2', '!u8.1'])).to.deep.equal({
      buf: [97, 98],
      u8: [1]
    });
  });

  it('keeps Dates, empty objects and empty arrays', () => {
    const d = new Date(0);
    expect(filterObject({ d, o: {}, l: [] }, ['*'])).to.deep.equal({ d, o: {}, l: [] });
  });

  it('rebuilds dotted and bracket keys as legacy paths', () => {
    expect(filterObject({ 'a.b': 1, 'c[0]': 2, 'd["x.y"]': 3 }, ['*'])).to.deep.equal({
      a: { b: 1 },
      c: [2],
      d: { 'x.y': 3 }
    });
    expect(filterObject({ a: { 'b.c': 2 } }, ['*'])).toStrictEqual({ a: { b: { c: undefined } } });
    expect(filterObject({ a: { b: 1 }, 'a.b': 2 }, ['*'])).to.deep.equal({ a: { b: 2 } });
  });

  it('preserves legacy handling of punctuation and empty path components', () => {
    expect(filterObject({ 'a[': 1, '.b': 2, 'c["d]"]': 3 }, ['*'])).toStrictEqual({
      'a[': 1,
      '': { b: 2 },
      c: { 'd]': 3 }
    });
    expect(filterObject({ '': { a: 1 } }, ['*'])).toStrictEqual({ a: undefined });
  });

  it('keeps path aliases from copying whole objects or inheriting values', () => {
    const object = { a: { b: 1 }, 'a.b': { c: 2 } };
    expect(filterObject(object, ['a.b'])).toStrictEqual({ a: { b: undefined } });
    expect(filterObject({ 'a.b.c': 1, a: null }, ['a.*.*'])).toStrictEqual({ a: { b: { c: 1 } } });
    const inherited = Object.create({ b: 2 });
    inherited['b.c'] = 3;
    expect(filterObject({ a: inherited }, ['a.*.*'])).toStrictEqual({ a: { b: { c: undefined } } });
  });

  it('does not mutate the input object or fields', () => {
    const data = { a: { b: 1, c: 2 } };
    const fields = ['*', '!a.c'];
    filterObject(data, fields);
    expect(data).to.deep.equal({ a: { b: 1, c: 2 } });
    expect(fields).to.deep.equal(['*', '!a.c']);
  });

  it('handles objects without a prototype', () => {
    const data = Object.create(null);
    data.a = 1;
    expect(filterObject(data, ['a'])).to.deep.equal({ a: 1 });
  });
});

describe('Pattern semantics', () => {
  const data = {
    a: { b: { c: 1 }, d: 2 },
    e: 3,
    'x+y': 4,
    '(p)': 5
  };

  it('"*" matches one level, "**" any depth', () => {
    expect(filterObject(data, ['a.*'])).to.deep.equal({ a: { d: 2 } });
    expect(filterObject(data, ['a.**'])).to.deep.equal({ a: { b: { c: 1 }, d: 2 } });
  });

  it('the last matching field wins', () => {
    expect(filterObject(data, ['a.**', '!a.b.c'])).to.deep.equal({ a: { d: 2 } });
    expect(filterObject(data, ['*', '!a.**', 'a.d'])).to.deep.equal({
      a: { d: 2 },
      e: 3,
      'x+y': 4,
      '(p)': 5
    });
  });

  it('regex special characters in fields are literal', () => {
    expect(filterObject(data, ['x+y', '(p)'])).to.deep.equal({ 'x+y': 4, '(p)': 5 });
    expect(filterObject({ xxy: 1 }, ['x+y'])).to.deep.equal({});
  });

  it('handles overlapping wildcards and optional trailing segments', () => {
    expect(filterObject({ a: { b: { d: { c: 1 } } } }, ['a.**.*.c'])).to.deep.equal({
      a: { b: { d: { c: 1 } } }
    });
    expect(filterObject({ a: { b: 1 } }, ['*.b.*'])).to.deep.equal({ a: { b: 1 } });
    const input = { a: { b: { c: 1 }, d: 2 }, b: 3, unrelated: 4 };
    expect(filterObject(input, ['**.b.**'])).to.deep.equal({ a: { b: { c: 1 } } });
    expect(filterObject(input, ['a.*.*'])).to.deep.equal({ a: { b: { c: 1 } } });
    expect(filterObject(input, ['a.*.*', 'a.**.c'])).to.deep.equal({ a: { b: { c: 1 } } });
  });

  it('does not retain oversized patterns in the cache', () => {
    const name = 'x'.repeat(300);
    expect(filterObject({ [name]: 1 }, [name])).to.deep.equal({ [name]: 1 });
  });

  it('stays correct after the pattern cache overflows', () => {
    for (let i = 0; i < 1100; i += 1) filterObject({ a: 1 }, [`f${i}`]);
    expect(filterObject(data, ['e'])).to.deep.equal({ e: 3 });
    expect(filterObject(data, ['e'])).to.deep.equal({ e: 3 });
  });
});

describe('flatObject', () => {
  it('preserves the published helper shape', () => {
    expect(flatObject({ a: { b: 1 }, c: [2] })).toStrictEqual({ 'a.b': 1, 'c.0': 2 });
  });
});

describe('Performance', () => {
  it('filters 2000 keys x 30 fields, 20 times, in under 500ms', () => {
    const big = {};
    for (let i = 0; i < 2000; i += 1) big[`k${i}`] = i;
    const fields = ['*'];
    for (let i = 0; i < 30; i += 1) fields.push(`!x${i}`);
    const start = Date.now();
    for (let i = 0; i < 20; i += 1) filterAll(big, fields);
    expect(Date.now() - start).to.be.below(500);
  });
});

describe('setPath', () => {
  it('rebuilds every fixture exactly like lodash/set', () => {
    const fixtures = [...objects, { a: [{ b: [1, [2, { c: 3 }]] }], 'x.y': { k: 1 }, n: null }];
    fixtures.forEach((obj) => {
      const ours = {};
      const theirs = {};
      const containers = new WeakSet();
      Object.values(flattenEntries(obj)).forEach(({ path, value }) => {
        setPath(ours, path, value, containers);
        lodashSet(theirs, path, value);
      });
      expect(ours).to.deep.equal(theirs);
      expect(ours).to.deep.equal(obj);
    });
  });

  it('index-like object keys become arrays (same as lodash/set)', () => {
    const ours = setPath({}, ['o', '0'], 1);
    expect(ours).to.deep.equal(lodashSet({}, ['o', '0'], 1));
    expect(ours).to.deep.equal({ o: [1] });
  });

  it('creates arrays for index keys and objects otherwise', () => {
    expect(setPath({}, ['a', '0', 'b'], 1)).to.deep.equal({ a: [{ b: 1 }] });
    expect(setPath({}, ['a', '01'], 1)).to.deep.equal({ a: { '01': 1 } });
  });

  it('skips unsafe path segments at any depth', () => {
    ['__proto__', 'constructor', 'prototype'].forEach((unsafe) => {
      const target = {};
      setPath(target, [unsafe, 'polluted'], 1);
      setPath(target, ['a', unsafe, 'polluted'], 1);
      setPath(target, ['a', 'b', unsafe], 1);
      expect(Object.keys(target)).to.deep.equal([]);
    });
    expect({}.polluted).to.equal(undefined);
    expect(Object.prototype.polluted).to.equal(undefined);
  });

  it('never descends into inherited objects', () => {
    const proto = { shared: { x: 1 } };
    const target = Object.create(proto);
    setPath(target, ['shared', 'y'], 2);
    expect(proto.shared).to.deep.equal({ x: 1 });
    expect(target.shared).to.deep.equal({ y: 2 });
  });

  it('keeps array lengths and index limits under its control', () => {
    const result = {};
    const containers = new WeakSet();
    setPath(result, ['items', '0'], 1, containers);
    setPath(result, ['items', 'length'], 0, containers);
    setPath(result, ['items', 'length', 'extra'], 1, containers);
    setPath(result, ['object', '9007199254740991'], 1, containers);
    expect(result).toStrictEqual({ items: [1], object: { 9007199254740991: 1 } });
  });

  it('ignores an empty path', () => {
    expect(setPath({ a: 1 }, [], 2)).to.deep.equal({ a: 1 });
  });
});
