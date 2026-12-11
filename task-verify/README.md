# Prerender batch acceptance

These scripts turn the prerender service ticket into repeatable checks against
the local jsdom checkout. The implementation under
[`../examples/prerender-batch`](../examples/prerender-batch/README.md) uses a
recycled jsdom document, per-page script scope reset, listener cleanup through
`document.open()`, and a shared resource cache.

## Run all checks

```sh
npm run verify:prerender
```

This runs:

```sh
node --expose-gc task-verify/prerender-acceptance.js
node --expose-gc task-verify/prerender-bench.js --strict --samples=3
node --expose-gc task-verify/prerender-css-cache.js --strict
```

The individual npm entries are `verify:prerender-bench` and
`verify:prerender-css`. JSON results are written to
`artifacts/prerender-bench-result.json` and
`artifacts/prerender-css-cache-result.json`.

## Contract mapping

| Ticket requirement                                  | Check                                                                                                                                                                                                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Second page script reads page number `1`            | `prerender-acceptance.js` renders 300 pages and asserts every fixture page reports `1`; it specifically asserts the second result.                                                                                      |
| Previous page listeners must not follow             | After 300 pages, the acceptance script dispatches 200 `prerender:tick` events and 200 button clicks. The recycled batch records exactly 200 calls for each current listener.                                            |
| Original reuse leak is reproducible                 | A separate one-window control runs the same page script 301 times without reset. It observes the second page number as `2`, the final counter as `301`, and `301 × 200 = 60,200` callback invocations.                  |
| Same 185 KB stylesheet is fetched once for 50 pages | `prerender-css-cache.js` starts a local HTTP server, runs 50 linked pages through one shared cache, and asserts one origin request, one cache miss, 49 hits, and `189,448` body bytes (about 185.01 KiB), below 200 KB. |
| 300-page peak heap stays under 120 MB               | `prerender-bench.js` samples heap after each page across three samples and fails strict mode above 120 MB.                                                                                                              |
| Heap returns below 60 MB within one second          | After closing the batch, the benchmark runs GC and polls `process.memoryUsage().heapUsed` for up to 1,000 ms.                                                                                                           |
| Round time enters 900 ms and never exceeds 1,100 ms | Three fresh samples are measured. Strict mode requires the median to be at most 900 ms and every sample to be at most 1,100 ms.                                                                                         |
| Stylesheet parsing remains clean                    | The CSS check asserts zero jsdom errors and one loaded stylesheet per page.                                                                                                                                             |

## Workload notes

The benchmark uses deterministic in-process fixtures and a loopback server for
the stylesheet. It does not add artificial network delays or millisecond sleeps
to the page path. Memory thresholds use Node's GC-visible `heapUsed`; RSS is
also recorded because jsdom and VM contexts can retain RSS after V8 heap has
been collected. Timing is wall-clock time for constructing the batch and
rendering all pages in each sample, not a hand-selected inner loop.

The machine is shared with other local tasks, so the benchmark keeps three
samples and judges the median against the target and the worst sample against
the hard limit. Across repeated local runs, the 300-page samples stayed below
about `320 ms`, peak GC-visible heap stayed around `63–65 MB`, and heap
returned below 60 MB within about `12 ms` after close. The 50-page stylesheet
scenario loaded `189,448` bytes from the origin once; its measured round stayed
well below the reported `2,431 ms` baseline.
