# poepatch

Use it at https://hperssn.github.io/poepatch/

Shows which Path of Exile 2 patch notes affect a build. It is a static page: builds are read in the browser, and the page's Content-Security-Policy blocks network requests.

    npm start       # http://127.0.0.1:8123
    npm test
    npm run data    # refetch the patch notes and game data

A scheduled job runs `npm run data` every six hours. When there are new or edited notes, or a new Path of Building release, it pushes a branch for review. Nothing goes live until that branch is merged.

It accepts Path of Building PoE2 codes and in-game `.build` files. A static page cannot open pobb.in or poe.ninja links, because those sites do not allow it. Direct character import would need an OAuth app approved by GGG.

Each matching line is either direct (names a gem, notable, unique or item you have) or possible (changes a mechanic, ascendancy or basic attack you have). Buff and nerf labels are only given when the wording is clear.

Game data comes from [Path of Building PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) (MIT). Game content belongs to Grinding Gear Games.

The code is MIT licensed. That licence does not cover the patch notes or game data in `site/patches.js` and `site/game-data.js`.
