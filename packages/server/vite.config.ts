import { defineConfig } from 'vite';

/** The server in one file that needs nothing but Node: what deploy/setup.sh battles uploads. */
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: 'src/main.ts',
    target: 'node26',
    minify: true,
    rolldownOptions: { output: { entryFileNames: 'battles.mjs' } },
  },
});
