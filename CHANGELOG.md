# Changelog

## 1.1.0

### Security

- Drop circular references and reject unsafe path segments when building results.
- Evaluate overlapping wildcard groups without regex backtracking.
- Validate field arrays when filtering objects and publish with npm provenance.

### Performance

- Reuse compiled patterns across records and skip traversal for empty field lists.
- Remove runtime dependencies.

### Compatibility

- Preserve indexed filtering for Buffers and typed arrays, legacy dotted and bracket paths, and the `floppy-filter/lib/index.js` entry point.
- Preserve the Node.js 12 and npm 6 runtime minimums. The development toolchain runs on Node.js 22.12+ on a version supported by Vitest.
- The browser bundle is UMD, exposes `window.floppyFilter`, and targets ES2015.
