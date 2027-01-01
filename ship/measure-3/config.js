// Every tunable lives here. Override any of these through mountMeasure(el, { ... }).
export const DEFAULTS = {
  // 'auto' | 'eighthwall' | 'webxr' | 'demo'
  backend: 'auto',

  // Optional. With a (free tier) key from https://launchar.app, iPhones run on real ARKit
  // tracking through an App Clip. Empty = 8th Wall engine directly inside Safari, no account.
  variantLaunchKey: '',

  // To self-host, copy the unmodified `dist` folder of @8thwall/engine-binary and point here.
  engineUrl: 'https://cdn.jsdelivr.net/npm/@8thwall/engine-binary@1.0.0/dist/xr.js',

  units: 'imperial', // 'imperial' | 'metric' (the user's own choice is remembered)
  storageKey: 'web-measure',

  minRange: 0.1, // metres
  maxRange: 8,
  snapPixels: 22, // reticle snaps to an existing endpoint inside this radius

  // Things to compare with (content/catalogue.json), and the folder that holds their 3D models and pictures.
  catalogue: null,
  comparisonFiles: './comparisons/',

  // Try out a new version of a model before it replaces the old one: { 'old.glb': 'new.glb' }.
  previewModels: {},

  // Shown in the ship's test report, to tell versions apart.
  build: 'dev',

  // Camera-to-line distance (metres) below which each ruler graduation level appears.
  tickDistances: [0.9, 0.5, 0.28],
}
