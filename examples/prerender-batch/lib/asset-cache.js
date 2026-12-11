"use strict";

const { requestInterceptor } = require("../../../lib/api.js");

/**
 * Process-wide immutable asset cache for a prerender batch.
 *
 * The cache is attached through jsdom's supported resource interceptor API.
 * A shared stylesheet is fetched once from the origin and every later JSDOM
 * document receives a fresh Response backed by the cached bytes.
 */
class SharedAssetCache {
  #entries = new Map();
  #maxEntries;

  constructor({ maxEntries = 64 } = {}) {
    this.#maxEntries = maxEntries;
    this.stats = {
      originRequests: 0,
      cacheMisses: 0,
      cacheHits: 0,
      originBytes: 0,
      cachedBytesServed: 0,
    };
    this.interceptor = requestInterceptor((request) => this.#handleRequest(request));
  }

  get size() {
    return this.#entries.size;
  }

  clear() {
    this.#entries.clear();
  }

  async #handleRequest(request) {
    const cacheKey = `${request.method} ${request.url}`;
    let entry = this.#entries.get(cacheKey);
    const wasCached = entry !== undefined;

    if (wasCached) {
      this.stats.cacheHits += 1;
      this.stats.cachedBytesServed += entry.body.length;
    } else {
      const response = await fetch(request.url, { method: request.method });
      if (!response.ok) {
        throw new Error(
          `Cached asset request failed with status ${response.status}: ${request.url}`,
        );
      }

      const body = Buffer.from(await response.arrayBuffer());
      entry = {
        body,
        contentType: response.headers.get("content-type") || "application/octet-stream",
      };
      this.#entries.set(cacheKey, entry);
      this.stats.originRequests += 1;
      this.stats.cacheMisses += 1;
      this.stats.originBytes += body.length;
      this.stats.cachedBytesServed += body.length;

      if (this.#entries.size > this.#maxEntries) {
        const oldestKey = this.#entries.keys().next().value;
        this.#entries.delete(oldestKey);
      }
    }

    return new Response(entry.body, {
      status: 200,
      headers: {
        "Content-Type": entry.contentType,
        "Content-Length": String(entry.body.length),
        "X-Prerender-Cache": wasCached ? "hit" : "miss",
      },
    });
  }
}

module.exports = { SharedAssetCache };
