"use strict";

const { PrerenderBatch } = require("./batch-prerenderer.js");
const { SharedAssetCache } = require("./asset-cache.js");
const {
  PAGE_SCRIPT_SOURCE,
  renderPageHtml,
  createSharedStylesheet,
  startStylesheetServer,
} = require("./page-fixtures.js");
const { memorySnapshot, forceGc, waitForHeapBelow } = require("./memory.js");

module.exports = {
  PrerenderBatch,
  SharedAssetCache,
  PAGE_SCRIPT_SOURCE,
  renderPageHtml,
  createSharedStylesheet,
  startStylesheetServer,
  memorySnapshot,
  forceGc,
  waitForHeapBelow,
};
