# Prerender batch with jsdom

This directory contains the reference implementation for the 300-page prerender
batch described by the task. It combines the three strategies that were
measured separately instead of choosing only one:

- One recycled jsdom document avoids paying the full `new JSDOM()` cost for
  every page.
- `document.open()` replaces the previous tree and removes listeners on the
  old nodes, document, and window.
- Each page's inline scripts run in a fresh wrapper scope, and page-owned
  global keys are removed before the next page. This prevents a page counter
  or listener set from inheriting the previous page's state.
- A shared `SharedAssetCache` is installed as a jsdom resource interceptor.
  The immutable 185 KB stylesheet is fetched once from the origin; later pages
  receive fresh `Response` objects backed by the cached bytes.
- The batch closes the recycled window at the end and the verification scripts
  run GC and poll heap usage for the one-second recovery contract.

The executable contract and measured budgets live in
[`../../task-verify`](../../task-verify/README.md).

## API

```js
const {
  PrerenderBatch,
  SharedAssetCache,
  createSharedStylesheet,
  startStylesheetServer,
} = require("./lib/index.js");

const cache = new SharedAssetCache();
const batch = new PrerenderBatch({ cache });

const pages = Array.from({ length: 300 }, (_, index) => ({ id: index + 1 }));
const results = await batch.renderMany(pages);

// Each result has pageNumber === "1" for the fixture's per-page counter.
await batch.close();
```

For the stylesheet check, pass the same `cache` to the batch and put the
stylesheet URL on every page:

```js
const stylesheet = createSharedStylesheet(185 * 1024);
const server = await startStylesheetServer(stylesheet.css);
const batch = new PrerenderBatch({ cache: new SharedAssetCache() });

await batch.renderMany(
  Array.from({ length: 50 }, (_, index) => ({
    id: index + 1,
    stylesheetUrl: server.url,
  })),
);
```

The fast recycled mode is intended for controlled prerender templates whose
inline scripts are executed by this batch runner. Pages that require the full
standard browser-realm isolation should use a fresh `JSDOM` per page; the
acceptance script includes the reused-window control that reproduces the
original listener accumulation.
