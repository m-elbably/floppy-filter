const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const INDEX = /^(?:0|[1-9]\d*)$/;
const PATH_SYNTAX = /\.|\[(?:[^[\]]*|(["'])(?:(?!\1)[^\\]|\\.)*?\1)\]/;
const PATH_PUNCTUATION = /[.[\]]/;
const PATH_PART =
  /[^.[\]]+|\[(?:(-?\d+(?:\.\d+)?)|(["'])((?:(?!\2)[^\\]|\\.)*?)\2)\]|(?=(?:\.|\[\])(?:\.|\[\]|$))/g;
const enumerable = (object, key) => Object.prototype.propertyIsEnumerable.call(object, key);

function isObject(value) {
  return value != null && typeof value === 'object';
}

function flattenEntries(source) {
  const entries = Object.create(null);
  const ancestors = new WeakSet();
  const path = [];

  function walk(object, keys, prefix, ambiguous) {
    ancestors.add(object);
    for (const key of keys) {
      if (UNSAFE_KEYS.has(key)) continue;
      const value = object[key];
      if (isObject(value) && ancestors.has(value)) continue;

      const name = prefix ? prefix + '.' + key : key;
      const joined = ambiguous || PATH_PUNCTUATION.test(key) || (path.length > 0 && !prefix);
      path.push(key);
      const children = isObject(value) ? Object.keys(value) : null;
      if (children && children.length) {
        walk(value, children, name, joined);
      } else {
        entries[name] = { path: path.slice(), value, ambiguous: joined };
      }
      path.pop();
    }
    ancestors.delete(object);
  }

  walk(source, Object.keys(source), '', false);
  return entries;
}

function flatObject(object) {
  const result = {};
  const entries = flattenEntries(object);
  for (const key of Object.keys(entries)) result[key] = entries[key].value;
  return result;
}

function toPath(key) {
  if (!PATH_SYNTAX.test(key)) return [key];
  const path = key.startsWith('.') ? [''] : [];
  key.replace(PATH_PART, (match, number, quote, text) => {
    path.push(quote ? text.replace(/\\(\\)?/g, '$1') : number || match);
    return match;
  });
  return path;
}

function getOwnLeaf(source, key, path) {
  if (enumerable(source, key)) path = [key];
  for (const part of path) {
    if (source == null || UNSAFE_KEYS.has(part) || !enumerable(source, part)) return undefined;
    source = source[part];
  }
  return isObject(source) && Object.keys(source).length ? undefined : source;
}

function setPath(target, path, value, containers = new WeakSet()) {
  if (path.length === 0 || path.some((key) => UNSAFE_KEYS.has(key))) return target;

  let node = target;
  for (let i = 0; i < path.length - 1; i += 1) {
    const key = path[i];
    if (Array.isArray(node) && key === 'length') return target;
    if (!enumerable(node, key) || !containers.has(node[key])) {
      const next = path[i + 1];
      node[key] = INDEX.test(next) && Number(next) < Number.MAX_SAFE_INTEGER ? [] : {};
      containers.add(node[key]);
    }
    node = node[key];
  }
  const key = path[path.length - 1];
  if (!Array.isArray(node) || key !== 'length') node[key] = value;
  return target;
}

module.exports = { flatObject, flattenEntries, getOwnLeaf, toPath, setPath };
