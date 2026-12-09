const { flattenEntries, getOwnLeaf, toPath, setPath } = require('./utils');

const REGEXP_SPECIAL_CHARS = /[-/\\^$+?.()|[\]{}]/g;
const REGEXP_ANY = /\.?\*+\.?/g;
const REGEXP_STARS = /\*+/;
const REGEXP_DOT = /\./g;

function detectRegexpPattern(match, index, string) {
  const quantifier =
    (string[0] === '*' || match[0] === '.') && match[match.length - 1] === '.' ? '+' : '*';

  const matcher = match.indexOf('**') === -1 ? '[^.]' : '.';
  const pattern = match.replace(REGEXP_DOT, '\\$&').replace(REGEXP_STARS, matcher + quantifier);

  return index + match.length === string.length ? `(?:${pattern})?` : pattern;
}

function escapeRegexp(match, index, string) {
  if (match === '.' && (string[index - 1] === '*' || string[index + 1] === '*')) {
    return match;
  }

  return `\\${match}`;
}

const MAX_CACHE = 1000;
const patternCache = new Map();
const LINE_BREAK = /[\n\r\u2028\u2029]/;

function matchWildcards(key, tokens) {
  let current = new Uint8Array(key.length + 1);
  let next = new Uint8Array(key.length + 1);
  current[0] = 1;

  // Track reachable offsets once per token instead of retrying wildcard splits.
  for (const token of tokens) {
    if (token === null) {
      if (current[key.length]) return true;
      continue;
    }
    if (typeof token === 'string') {
      next[0] = 0;
      for (let i = 1; i <= key.length; i += 1) {
        next[i] = current[i - 1] && key[i - 1] === token;
      }
    } else {
      next[0] = token.required ? 0 : current[0];
      for (let i = 1; i <= key.length; i += 1) {
        const allowed = token.deep ? !LINE_BREAK.test(key[i - 1]) : key[i - 1] !== '.';
        next[i] = (!token.required && current[i]) || (allowed && (next[i - 1] || current[i - 1]));
      }
    }
    const previous = current;
    current = next;
    next = previous;
  }
  return current[key.length] === 1;
}

function createMatcher(pattern) {
  const wildcards = [];
  pattern.replace(REGEXP_ANY, (wildcard, index) => {
    wildcards.push({ wildcard, index });
    return wildcard;
  });
  if (wildcards.length === 0) return (key) => key === pattern;

  if (wildcards.length === 1) {
    const expression = pattern
      .replace(REGEXP_SPECIAL_CHARS, escapeRegexp)
      .replace(REGEXP_ANY, detectRegexpPattern);
    const regExp = new RegExp(`^${expression}$`);
    return (key) => regExp.test(key);
  }

  const tokens = [];
  let offset = 0;
  for (const { wildcard, index } of wildcards) {
    for (let i = offset; i < index; i += 1) tokens.push(pattern[i]);
    const prefix = wildcard.startsWith('.');
    const suffix = wildcard.endsWith('.');
    const optional = index + wildcard.length === pattern.length;
    if (optional) tokens.push(null);
    if (prefix) tokens.push('.');
    tokens.push({
      deep: wildcard.includes('**'),
      required: (pattern[0] === '*' || prefix) && suffix
    });
    if (suffix) tokens.push('.');
    offset = index + wildcard.length;
  }
  for (let i = offset; i < pattern.length; i += 1) tokens.push(pattern[i]);
  return (key) => matchWildcards(key, tokens);
}

function compilePattern(pattern) {
  let matches = patternCache.get(pattern);
  if (matches === undefined) {
    matches = createMatcher(pattern);
    if (pattern.length <= 256) {
      if (patternCache.size >= MAX_CACHE) patternCache.clear();
      patternCache.set(pattern, matches);
    }
  }
  return matches;
}

function compileFields(fields) {
  if (!Array.isArray(fields)) throw new TypeError('fields must be an array of strings');

  const allAllowed = fields[0] === '*';
  const matchers = [];
  for (let i = allAllowed ? 1 : 0; i < fields.length; i += 1) {
    const field = fields[i];
    if (typeof field !== 'string') throw new TypeError('fields must be an array of strings');
    const negated = field.startsWith('!');
    matchers.push({ negated, matches: compilePattern(negated ? field.slice(1) : field) });
  }

  return { allAllowed, matchers };
}

function applyFilter(object, { allAllowed, matchers }) {
  const result = {};
  if (!allAllowed && matchers.length === 0) return result;

  const containers = new WeakSet();
  const entries = flattenEntries(object);
  Object.keys(entries).forEach((key) => {
    let { path, value } = entries[key];
    const { ambiguous } = entries[key];
    // Last matching field wins
    let matchedIdx = -1;
    for (let i = matchers.length - 1; i >= 0; i -= 1) {
      if (matchers[i].matches(key)) {
        matchedIdx = i;
        break;
      }
    }

    const allowed = matchedIdx >= 0 ? !matchers[matchedIdx].negated : allAllowed;
    if (allowed) {
      if (ambiguous) path = toPath(key);
      if (
        ambiguous ||
        (path.length > 1 && Object.prototype.propertyIsEnumerable.call(object, key))
      ) {
        value = getOwnLeaf(object, key, path);
      }
      setPath(result, path, value, containers);
    }
  });

  return result;
}

function filterObject(object, fields) {
  if (object == null || typeof object !== 'object') {
    return object;
  }

  return applyFilter(object, compileFields(fields));
}

function filterObjects(objects, fields) {
  if (objects == null || !Array.isArray(objects)) {
    return objects;
  }

  let compiled;
  return objects.map((object) => {
    if (object == null || typeof object !== 'object') return object;
    if (compiled === undefined) compiled = compileFields(fields);
    return applyFilter(object, compiled);
  });
}

function filterAll(source, fields) {
  if (Array.isArray(source)) {
    return filterObjects(source, fields);
  }

  return filterObject(source, fields);
}

module.exports = {
  filterObject,
  filterObjects,
  filterAll
};
