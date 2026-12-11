#!/usr/bin/env node
"use strict";

/* eslint-disable no-console */

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const {
  PrerenderBatch,
  memorySnapshot,
  forceGc,
  waitForHeapBelow,
} = require("../examples/prerender-batch/lib/index.js");

const PAGE_COUNT = Number(process.env.PRERENDER_PAGE_COUNT ?? 300);
const SAMPLE_COUNT = Number(process.env.PRERENDER_SAMPLES ?? 3);
const TARGET_ROUND_MS = 900;
const HARD_ROUND_MS = 1100;
const PEAK_HEAP_LIMIT_MB = 120;
const FINAL_HEAP_LIMIT_MB = 60;
const RECOVERY_LIMIT_MS = 1000;

function parseArgs(argv) {
  const args = { strict: false, samples: SAMPLE_COUNT };
  for (const argument of argv.slice(2)) {
    if (argument === "--strict") {
      args.strict = true;
    } else if (argument.startsWith("--samples=")) {
      args.samples = Number(argument.slice("--samples=".length));
    }
  }
  return args;
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function roundNumber(value, digits = 2) {
  return Number(value.toFixed(digits));
}

async function runSample(sampleIndex) {
  forceGc();
  const before = memorySnapshot();
  let peakHeapMb = before.heapUsedMb;

  const startedAt = performance.now();
  const batch = new PrerenderBatch();
  peakHeapMb = Math.max(peakHeapMb, memorySnapshot().heapUsedMb);

  const pages = Array.from({ length: PAGE_COUNT }, (_, index) => ({ id: index + 1 }));
  const results = await batch.renderMany(pages, {
    onPage: () => {
      peakHeapMb = Math.max(peakHeapMb, memorySnapshot().heapUsedMb);
    },
  });
  const roundMs = performance.now() - startedAt;

  const correctness = {
    pageCount: results.length,
    secondPageNumber: results[1]?.pageNumber ?? null,
    everyPageNumberIsOne: results.every((result) => result.pageNumber === "1"),
    noLoadTimeouts: results.every((result) => !result.loadTimedOut),
    errorCount: batch.errors.length,
  };

  await batch.close();
  forceGc();
  const afterClose = memorySnapshot();
  const recovery = await waitForHeapBelow(FINAL_HEAP_LIMIT_MB, {
    timeoutMs: RECOVERY_LIMIT_MS,
    intervalMs: 25,
  });

  return {
    sampleIndex,
    pageCount: PAGE_COUNT,
    roundMs: roundNumber(roundMs),
    perPageMs: roundNumber(roundMs / PAGE_COUNT, 3),
    before,
    peakHeapMb: roundNumber(peakHeapMb),
    afterClose,
    recovery,
    correctness,
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const samples = [];

  for (let sampleIndex = 0; sampleIndex < args.samples; sampleIndex += 1) {
    const sample = await runSample(sampleIndex);
    samples.push(sample);
    console.log(
      `sample ${sampleIndex + 1}/${args.samples}: round=${sample.roundMs}ms ` +
        `perPage=${sample.perPageMs}ms peakHeap=${sample.peakHeapMb}MB ` +
        `recovered=${sample.recovery.recovered} in ${sample.recovery.elapsedMs}ms ` +
        `page2=${sample.correctness.secondPageNumber}`,
    );
  }

  const roundTimes = samples.map((sample) => sample.roundMs);
  const summary = {
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      exposeGc: typeof global.gc === "function",
    },
    scenario: `${PAGE_COUNT}-page prerender round with recycled document and per-page script scope`,
    budgets: {
      targetRoundMs: TARGET_ROUND_MS,
      hardRoundMs: HARD_ROUND_MS,
      peakHeapMb: PEAK_HEAP_LIMIT_MB,
      finalHeapMb: FINAL_HEAP_LIMIT_MB,
      recoveryMs: RECOVERY_LIMIT_MS,
    },
    config: { pageCount: PAGE_COUNT, sampleCount: args.samples },
    samples,
    aggregate: {
      medianRoundMs: roundNumber(median(roundTimes)),
      worstRoundMs: roundNumber(Math.max(...roundTimes)),
      worstPeakHeapMb: roundNumber(Math.max(...samples.map((sample) => sample.peakHeapMb))),
      slowestRecoveryMs: roundNumber(
        Math.max(...samples.map((sample) => sample.recovery.elapsedMs)),
      ),
      allCorrect: samples.every((sample) => sample.correctness.everyPageNumberIsOne),
    },
  };

  summary.pass =
    summary.aggregate.allCorrect &&
    samples.every((sample) => sample.peakHeapMb <= PEAK_HEAP_LIMIT_MB) &&
    samples.every(
      (sample) =>
        sample.recovery.recovered &&
        sample.recovery.heapUsedMb < FINAL_HEAP_LIMIT_MB &&
        sample.recovery.elapsedMs <= RECOVERY_LIMIT_MS,
    ) &&
    summary.aggregate.medianRoundMs <= TARGET_ROUND_MS &&
    summary.aggregate.worstRoundMs <= HARD_ROUND_MS;

  const artifactPath = path.join(__dirname, "..", "artifacts", "prerender-bench-result.json");
  fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
  fs.writeFileSync(artifactPath, `${JSON.stringify(summary, null, 2)}\n`);

  console.log(`\n${JSON.stringify(summary.aggregate, null, 2)}`);
  console.log(summary.pass ? "PRERENDER BENCH OK" : "PRERENDER BENCH BUDGET EXCEEDED");

  if (args.strict && !summary.pass) {
    console.error("PRERENDER BENCH STRICT FAILED");
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
