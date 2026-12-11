"use strict";

const { performance } = require("node:perf_hooks");

const MEGABYTE = 1024 * 1024;

function roundToTwo(value) {
  return Number(value.toFixed(2));
}

function memorySnapshot() {
  const usage = process.memoryUsage();
  return {
    heapUsedMb: roundToTwo(usage.heapUsed / MEGABYTE),
    heapTotalMb: roundToTwo(usage.heapTotal / MEGABYTE),
    rssMb: roundToTwo(usage.rss / MEGABYTE),
    externalMb: roundToTwo(usage.external / MEGABYTE),
  };
}

function forceGc() {
  if (typeof global.gc === "function") {
    global.gc();
  }
}

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function waitForHeapBelow(limitMb, { timeoutMs = 1000, intervalMs = 25 } = {}) {
  const startedAt = performance.now();
  const samples = [];
  let snapshot;

  forceGc();
  snapshot = memorySnapshot();
  samples.push(snapshot.heapUsedMb);

  while (performance.now() - startedAt < timeoutMs) {
    if (snapshot.heapUsedMb < limitMb) {
      return {
        recovered: true,
        elapsedMs: roundToTwo(performance.now() - startedAt),
        limitMb,
        ...snapshot,
        samples,
      };
    }

    await sleep(intervalMs);
    forceGc();
    snapshot = memorySnapshot();
    samples.push(snapshot.heapUsedMb);
  }

  return {
    recovered: false,
    elapsedMs: roundToTwo(performance.now() - startedAt),
    limitMb,
    ...snapshot,
    samples,
  };
}

module.exports = {
  MEGABYTE,
  memorySnapshot,
  forceGc,
  waitForHeapBelow,
};
