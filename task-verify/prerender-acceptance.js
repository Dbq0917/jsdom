#!/usr/bin/env node
"use strict";

/* eslint-disable no-console */

const assert = require("node:assert/strict");

const { JSDOM, VirtualConsole } = require("../lib/api.js");
const {
  PrerenderBatch,
  PAGE_SCRIPT_SOURCE,
  renderPageHtml,
} = require("../examples/prerender-batch/lib/index.js");

const PAGE_COUNT = 300;
const DISPATCH_COUNT = 200;

const passed = [];
const failures = [];

async function check(name, callback) {
  try {
    await callback();
    passed.push(name);
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`FAIL  ${name} -- ${error.message}`);
    if (error.stack) {
      console.error(error.stack.split("\n").slice(1, 7).join("\n"));
    }
  }
}

function runNaiveReuseControl() {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", () => {});

  const dom = new JSDOM(
    "<!doctype html><body><span data-testid='page-number'>pending</span>" +
      "<button type='button' data-testid='dispatch-button'></button></body>",
    { runScripts: "dangerously", virtualConsole },
  );
  const { window } = dom;
  const { document } = window;

  let secondPageNumber = null;

  // The incident trace reaches page number 301 after the initial page and
  // 300 replaced pages. Each execution adds one window-level listener.
  for (let page = 1; page <= PAGE_COUNT + 1; page += 1) {
    document.body.innerHTML =
      "<span data-testid='page-number'>pending</span>" +
      "<button type='button' data-testid='dispatch-button'>Dispatch</button>";
    window.eval(PAGE_SCRIPT_SOURCE);
    if (page === 2) {
      secondPageNumber = document.querySelector("[data-testid='page-number']").textContent;
    }
  }

  for (let dispatch = 0; dispatch < DISPATCH_COUNT; dispatch += 1) {
    window.dispatchEvent(new window.Event("prerender:tick"));
  }

  const result = {
    secondPageNumber,
    finalPageNumber: document.querySelector("[data-testid='page-number']").textContent,
    callbackCalls: window.__prerenderTickCalls,
    listenerExecutions: PAGE_COUNT + 1,
  };
  dom.window.close();
  return result;
}

async function main() {
  await check("recycled batch gives the second page a fresh page number 1", async () => {
    const batch = new PrerenderBatch();
    const pages = Array.from({ length: PAGE_COUNT }, (_, index) => ({ id: index + 1 }));
    const results = await batch.renderMany(pages);

    assert.equal(results.length, PAGE_COUNT);
    assert.equal(results[1].pageNumber, "1");
    assert.deepEqual([...new Set(results.map((result) => result.pageNumber))], ["1"]);
    assert.match(results[1].html, /data-page-id="2"/);
    assert.match(results[1].html, /data-marker="prerender-page-2"/);
    assert.doesNotMatch(results[1].html, /data-marker="prerender-page-1"/);

    for (let dispatch = 0; dispatch < DISPATCH_COUNT; dispatch += 1) {
      batch.dispatchWindowEvent("prerender:tick");
      batch.dispatchDispatchButtonClick();
    }

    const state = batch.getWindowState();
    assert.equal(state.tickCalls, DISPATCH_COUNT);
    assert.equal(state.clickCalls, DISPATCH_COUNT);

    await batch.close();
  });

  await check("the naive reused-window control reproduces the 60,200 callback leak", () => {
    const control = runNaiveReuseControl();
    assert.equal(control.secondPageNumber, "2");
    assert.equal(control.finalPageNumber, String(PAGE_COUNT + 1));
    assert.equal(control.callbackCalls, (PAGE_COUNT + 1) * DISPATCH_COUNT);
    assert.equal(control.callbackCalls, 60_200);
  });

  await check("page HTML carries the shared stylesheet URL when requested", async () => {
    const html = renderPageHtml({
      id: 7,
      stylesheetUrl: "http://127.0.0.1:18080/assets/prerender.css",
    });
    assert.match(html, /href="http:\/\/127\.0\.0\.1:18080\/assets\/prerender\.css"/);
  });

  console.log(`\n${passed.length} acceptance checks passed, ${failures.length} failed`);
  if (failures.length > 0) {
    console.error("PRERENDER ACCEPTANCE FAILED");
    process.exitCode = 1;
    return;
  }
  console.log("PRERENDER ACCEPTANCE OK");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
