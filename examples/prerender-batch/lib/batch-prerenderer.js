"use strict";

const vm = require("node:vm");

const { JSDOM, VirtualConsole } = require("../../../lib/api.js");
const { renderPageHtml } = require("./page-fixtures.js");

const EMPTY_HTML = "<!doctype html><html><head></head><body></body></html>";

function waitForWindowLoad(window, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let timer;

    function finish(timedOut) {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("load", onLoad);
      resolve({ timedOut });
    }

    function onLoad() {
      finish(false);
    }

    timer = setTimeout(() => finish(true), timeoutMs);
    timer.unref();
    window.addEventListener("load", onLoad);
  });
}

/**
 * Renders a sequence of prerender pages with one recycled jsdom document.
 *
 * `document.open()` replaces the previous tree and removes event listeners
 * attached to the old nodes, document, and window. Inline page scripts are
 * executed in a fresh function scope for every page, and page-owned global
 * properties added to the reused VM context are removed before the next page.
 * Resource responses are shared through the injected asset cache.
 */
class PrerenderBatch {
  constructor(options = {}) {
    this.loadTimeoutMs = options.loadTimeoutMs ?? 10_000;
    this.virtualConsole = new VirtualConsole();
    this.virtualConsole.on("jsdomError", (error) => {
      this.errors.push(error);
    });
    this.errors = [];
    this.pageSequence = 0;

    this.cache = options.cache ?? null;
    this.dom = new JSDOM(EMPTY_HTML, {
      runScripts: "outside-only",
      pretendToBeVisual: options.pretendToBeVisual ?? false,
      url: options.url ?? "https://prerender.example/",
      virtualConsole: this.virtualConsole,
      resources: {
        ...(options.resources ?? {}),
        interceptors: [
          ...(options.resources?.interceptors ?? []),
          ...(this.cache === null ? [] : [this.cache.interceptor]),
        ],
      },
    });

    this.context = this.dom.getInternalVMContext();
    this.initialGlobalKeys = new Set(Reflect.ownKeys(this.context));
  }

  get window() {
    return this.dom.window;
  }

  async render(page) {
    this.pageSequence += 1;
    this.#resetPageGlobals();

    const html = optionsRenderHtml(this, page);
    const { window } = this.dom;
    const { document } = window;

    document.open();
    const loadResult = waitForWindowLoad(window, this.loadTimeoutMs);
    document.write(html);
    document.close();

    this.#executeInlineScripts(document);
    const load = await loadResult;

    const numberNode = document.querySelector("[data-testid='page-number']");
    const stylesheetCount = document.styleSheets.length;

    return {
      id: page.id,
      pageNumber: numberNode === null ? null : numberNode.textContent,
      stylesheetCount,
      loadTimedOut: load.timedOut,
      html: this.dom.serialize(),
      pageSequence: this.pageSequence,
    };
  }

  async renderMany(pages, { onPage } = {}) {
    const results = [];
    for (const page of pages) {
      const result = await this.render(page);
      results.push(result);
      onPage?.(result, page);
    }
    return results;
  }

  dispatchWindowEvent(type, eventInit = {}) {
    const { window } = this.dom;
    const event = new window.Event(type, eventInit);
    window.dispatchEvent(event);
  }

  dispatchDispatchButtonClick() {
    const { window } = this.dom;
    const button = window.document.querySelector("[data-testid='dispatch-button']");
    if (button === null) {
      throw new Error("The current page does not contain the dispatch button");
    }
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  }

  getWindowState() {
    return {
      pageCounter: this.dom.window.__prerenderPageCounter ?? null,
      tickCalls: this.dom.window.__prerenderTickCalls ?? 0,
      clickCalls: this.dom.window.__prerenderClickCalls ?? 0,
    };
  }

  async close() {
    this.dom.window.close();
  }

  #executeInlineScripts(document) {
    const scripts = Array.from(document.querySelectorAll("script:not([src])"));
    const source = scripts
      .filter((script) => {
        const type = script.getAttribute("type");
        return type === null || /^(?:text|application)\/javascript(?:;|$)|^module$/i.test(type);
      })
      .map((script) => script.textContent)
      .join("\n;\n");

    if (source.trim() === "") {
      return;
    }

    const wrappedSource = `(function () {\n${source}\n}).call(this);\n`;
    vm.runInContext(wrappedSource, this.context, {
      filename: `prerender-page-${this.pageSequence}.js`,
      displayErrors: false,
    });
  }

  #resetPageGlobals() {
    for (const key of Reflect.ownKeys(this.context)) {
      if (!this.initialGlobalKeys.has(key)) {
        delete this.context[key];
      }
    }
  }
}

function optionsRenderHtml(batch, page) {
  if (typeof page.html === "string") {
    return page.html;
  }
  return renderPageHtml(page);
}

module.exports = { PrerenderBatch };
