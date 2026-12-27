# Neon Tide - Port Solano

## Play (Windows)
1. Install Node.js LTS (https://nodejs.org) if you don't have it.
2. Extract the whole zip to a folder.
3. Double-click **START.bat**. The game opens in your browser (Chrome or Edge recommended).

Mac/Linux: `node server.mjs`.
Do not open dist/index.html directly: browsers block asset loading from files.

If graphics look broken or black, pick the WebGL renderer in the in-game settings.

## Develop
`npm install`, then `npm run dev`. `npm run build` updates the game that START.bat serves.
`node scripts/restore-assets.mjs` re-downloads missing textures, car model and shader compilers.
