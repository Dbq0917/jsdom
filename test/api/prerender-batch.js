"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha-sugar-free");

const {
  PrerenderBatch,
  SharedAssetCache,
  createSharedStylesheet,
  startStylesheetServer,
} = require("../../examples/prerender-batch/lib/index.js");

describe("API: prerender batch reference", () => {
  it("resets page script state and does not carry listeners to the next page", async () => {
    const batch = new PrerenderBatch();

    const results = await batch.renderMany([{ id: 1 }, { id: 2 }]);

    assert.equal(results[0].pageNumber, "1");
    assert.equal(results[1].pageNumber, "1");
    assert.match(results[1].html, /data-page-id="2"/);

    for (let dispatch = 0; dispatch < 3; dispatch += 1) {
      batch.dispatchWindowEvent("prerender:tick");
      batch.dispatchDispatchButtonClick();
    }

    const state = batch.getWindowState();
    assert.equal(state.tickCalls, 3);
    assert.equal(state.clickCalls, 3);

    await batch.close();
  });

  it("fetches a shared stylesheet once and reuses its bytes for later pages", async () => {
    const stylesheet = createSharedStylesheet(20 * 1024);
    const serverInfo = await startStylesheetServer(stylesheet.css);
    const cache = new SharedAssetCache();
    const batch = new PrerenderBatch({ cache });

    try {
      const results = await batch.renderMany([
        { id: 1, stylesheetUrl: serverInfo.url },
        { id: 2, stylesheetUrl: serverInfo.url },
      ]);

      assert.equal(results.length, 2);
      assert.deepEqual(
        results.map((result) => result.stylesheetCount),
        [1, 1],
      );
      assert.equal(serverInfo.stats.requestCount, 1);
      assert.equal(cache.stats.originRequests, 1);
      assert.equal(cache.stats.cacheMisses, 1);
      assert.equal(cache.stats.cacheHits, 1);
      assert.equal(batch.errors.length, 0);
    } finally {
      await batch.close();
      cache.clear();
      await serverInfo.close();
    }
  });
});
