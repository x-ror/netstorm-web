export default {
  // Lints and formats at once. Data files are excluded in biome.json, so a commit may stage nothing
  // Biome checks.
  '*.{js,mjs,cjs,ts,mts,cts,tsx,jsx,svelte,json,jsonc,yml,yaml,html,css}':
    'biome check --write --error-on-warnings --no-errors-on-unmatched',
};
