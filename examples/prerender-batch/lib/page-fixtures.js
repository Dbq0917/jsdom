"use strict";

const http = require("node:http");

const PAGE_SCRIPT_SOURCE = `
(function () {
  const pageNumber = (window.__prerenderPageCounter ?? 0) + 1;
  window.__prerenderPageCounter = pageNumber;

  const numberNode = document.querySelector("[data-testid='page-number']");
  if (numberNode !== null) {
    numberNode.textContent = String(pageNumber);
  }

  window.addEventListener("prerender:tick", () => {
    window.__prerenderTickCalls = (window.__prerenderTickCalls ?? 0) + 1;
  });

  const dispatchButton = document.querySelector("[data-testid='dispatch-button']");
  if (dispatchButton !== null) {
    dispatchButton.addEventListener("click", () => {
      window.__prerenderClickCalls = (window.__prerenderClickCalls ?? 0) + 1;
    });
  }
})();
`;

function renderPageHtml({ id = 1, stylesheetUrl = null, scriptSource = PAGE_SCRIPT_SOURCE } = {}) {
  const stylesheetLink =
    stylesheetUrl === null ? "" : `<link rel="stylesheet" href="${stylesheetUrl}">`;

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    ${stylesheetLink}
  </head>
  <body>
    <main class="prerender-page" data-page-id="${id}" data-marker="prerender-page-${id}">
      <h1>Prerender page ${id}</h1>
      <p>Page number: <span data-testid="page-number">pending</span></p>
      <button type="button" data-testid="dispatch-button">Dispatch events</button>
    </main>
    <script>${scriptSource}</script>
  </body>
</html>
`;
}

function createSharedStylesheet(targetBytes = 185 * 1024) {
  let css = "/* Shared prerender stylesheet for the batch verification fixture. */\n";
  let ruleIndex = 0;

  while (Buffer.byteLength(css) < targetBytes) {
    const hue = ruleIndex % 360;
    css +=
      `.prerender-rule-${ruleIndex}{` +
      "display:block;box-sizing:border-box;" +
      `margin:${ruleIndex % 32}px;padding:${ruleIndex % 16}px;` +
      `color:rgb(${ruleIndex % 256},${(ruleIndex * 7) % 256},${(ruleIndex * 13) % 256});` +
      `background-color:rgb(${(ruleIndex * 3) % 256},${(ruleIndex * 11) % 256},${(ruleIndex * 17) % 256});` +
      `border:1px solid rgb(${hue},${(hue * 2) % 256},${(hue * 3) % 256});` +
      `border-radius:${ruleIndex % 24}px;opacity:${(100 - (ruleIndex % 20)) / 100};` +
      "}\n";
    ruleIndex += 1;
  }

  return { css, ruleCount: ruleIndex, bytes: Buffer.byteLength(css) };
}

function startStylesheetServer(css) {
  const stats = {
    requestCount: 0,
    bodyBytes: 0,
    headerBytes: 0,
  };

  const server = http.createServer((request, response) => {
    stats.requestCount += 1;
    stats.headerBytes += Buffer.byteLength(`${request.method} ${request.url} HTTP/1.1\r\n`);
    response.writeHead(200, {
      "Content-Type": "text/css; charset=utf-8",
      "Content-Length": String(Buffer.byteLength(css)),
      "Cache-Control": "no-store",
    });
    response.end(css);
    stats.bodyBytes += Buffer.byteLength(css);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        server,
        stats,
        url: `http://127.0.0.1:${address.port}/assets/prerender.css`,
        close: () =>
          new Promise((resolveClose, rejectClose) => {
            server.close((error) => (error ? rejectClose(error) : resolveClose()));
          }),
      });
    });
  });
}

module.exports = {
  PAGE_SCRIPT_SOURCE,
  renderPageHtml,
  createSharedStylesheet,
  startStylesheetServer,
};
