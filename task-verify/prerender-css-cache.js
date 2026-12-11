#!/usr/bin/env node
"use strict";

/* eslint-disable no-console */

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const {
  PrerenderBatch,
  SharedAssetCache,
  createSharedStylesheet,
  startStylesheetServer,
  forceGc,
  waitForHeapBelow,
} = require("../examples/prerender-batch/lib/index.js");

const PAGE_COUNT = Number(process.env.PRERENDER_CSS_PAGE_COUNT ?? 50);
const TRAFFIC_LIMIT_BYTES = 200 * 1024;
const BASELINE_CSS_ROUND_MS = 2431;

function parseArgs(argv) {
  return { strict: argv.includes("--strict") };
}

async function main() {
  const args = parseArgs(process.argv);
  const stylesheet = createSharedStylesheet(185 * 1024);
  const serverInfo = await startStylesheetServer(stylesheet.css);
  const cache = new SharedAssetCache();
  const batch = new PrerenderBatch({ cache });

  const pages = Array.from({ length: PAGE_COUNT }, (_, index) => ({
    id: index + 1,
    stylesheetUrl: serverInfo.url,
  }));

  let peakHeapMb = process.memoryUsage().heapUsed / (1024 * 1024);
  const startedAt = performance.now();
  const results = await batch.renderMany(pages, {
    onPage: () => {
      peakHeapMb = Math.max(peakHeapMb, process.memoryUsage().heapUsed / (1024 * 1024));
    },
  });
  const roundMs = performance.now() - startedAt;

  const correctness = {
    pageCount: results.length,
    everyPageNumberIsOne: results.every((result) => result.pageNumber === "1"),
    everyPageLoadedOneStylesheet: results.every((result) => result.stylesheetCount === 1),
    noLoadTimeouts: results.every((result) => !result.loadTimedOut),
    jsdomErrorCount: batch.errors.length,
    jsdomErrors: batch.errors.slice(0, 3).map((error) => String(error?.message ?? error)),
  };

  await batch.close();
  cache.clear();
  await serverInfo.close();
  forceGc();
  const recovery = await waitForHeapBelow(60, { timeoutMs: 1000, intervalMs: 25 });

  const summary = {
    generatedAt: new Date().toISOString(),
    scenario: `${PAGE_COUNT} pages sharing one ${(stylesheet.bytes / 1024).toFixed(1)}KB stylesheet`,
    stylesheet: {
      ruleCount: stylesheet.ruleCount,
      bytes: stylesheet.bytes,
      kilobytes: Number((stylesheet.bytes / 1024).toFixed(2)),
    },
    timing: {
      roundMs: Number(roundMs.toFixed(2)),
      perPageMs: Number((roundMs / PAGE_COUNT).toFixed(3)),
      reportedBaselineRoundMs: BASELINE_CSS_ROUND_MS,
      fasterThanBaseline: roundMs < BASELINE_CSS_ROUND_MS,
    },
    traffic: {
      limitBytes: TRAFFIC_LIMIT_BYTES,
      originServerRequests: serverInfo.stats.requestCount,
      originBodyBytes: serverInfo.stats.bodyBytes,
      originBodyKilobytes: Number((serverInfo.stats.bodyBytes / 1024).toFixed(2)),
      cacheOriginRequests: cache.stats.originRequests,
      cacheMisses: cache.stats.cacheMisses,
      cacheHits: cache.stats.cacheHits,
      cacheOriginBytes: cache.stats.originBytes,
      cacheServedBytes: cache.stats.cachedBytesServed,
    },
    memory: {
      peakHeapMb: Number(peakHeapMb.toFixed(2)),
      recovery,
    },
    correctness,
  };

  summary.pass =
    correctness.pageCount === PAGE_COUNT &&
    correctness.everyPageNumberIsOne &&
    correctness.everyPageLoadedOneStylesheet &&
    correctness.noLoadTimeouts &&
    correctness.jsdomErrorCount === 0 &&
    serverInfo.stats.requestCount === 1 &&
    cache.stats.originRequests === 1 &&
    cache.stats.cacheMisses === 1 &&
    cache.stats.cacheHits === PAGE_COUNT - 1 &&
    serverInfo.stats.bodyBytes === stylesheet.bytes &&
    serverInfo.stats.bodyBytes <= TRAFFIC_LIMIT_BYTES &&
    roundMs < BASELINE_CSS_ROUND_MS;

  const artifactPath = path.join(__dirname, "..", "artifacts", "prerender-css-cache-result.json");
  fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
  fs.writeFileSync(artifactPath, `${JSON.stringify(summary, null, 2)}\n`);

  console.log(JSON.stringify(summary, null, 2));
  console.log(summary.pass ? "PRERENDER CSS CACHE OK" : "PRERENDER CSS CACHE FAILED");

  if (args.strict && !summary.pass) {
    console.error("PRERENDER CSS CACHE STRICT FAILED");
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
