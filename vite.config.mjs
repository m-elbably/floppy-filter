import { defineConfig } from 'vite';

// Node consumers load src/ directly (package.json "main"); Vite builds only the browser bundle.
export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.js',
      name: 'floppyFilter', // window.floppyFilter
      formats: ['umd'],
      fileName: () => 'floppy-filter.min.js'
    },
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2015',
    sourcemap: false
  }
});
