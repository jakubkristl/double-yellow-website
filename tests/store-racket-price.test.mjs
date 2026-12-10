// The store HTML itself must list racket hire at €3 after 1 Nov 2026.
// A browser-only update is not enough: the live pages were still serving €2.50
// in the document. Runs with the other page tests against a built site (BASE_URL).

import { test } from "node:test";
import assert from "node:assert/strict";

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";

const RACKET_PRICE = /Racket Rental<\/h3>\s*<div class="store-card-price">€3\.00<\/div>/;
const TOWEL_PRICE = /Towel Rental<\/h3>\s*<div class="store-card-price">€1\.00<\/div>/;

async function html(path) {
  const response = await fetch(`${BASE_URL}${path}`);
  assert.equal(response.status, 200, path);
  return response.text();
}

for (const path of ["/store", "/en/store"]) {
  test(`${path} shows €3 racket hire in the page HTML`, async () => {
    const body = await html(path);
    assert.match(body, RACKET_PRICE);
    assert.match(body, TOWEL_PRICE);
    assert.equal(
      body.includes('class="store-card-price">€2.50<'),
      false,
      `${path} must not list the old racket hire price`,
    );
  });
}
