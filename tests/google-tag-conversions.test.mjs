// Google tag page-view conversion regression test.
//
// Unlike booking-conversion.test.mjs this loads the real Google tag
// (gtag.js / gtm.js), because the page-view conversions come from remote
// rules in the AW-17840430561 tag config. Nothing reaches Google:
// measurement hosts are DNS-mapped to 127.0.0.1, every measurement request
// is answered locally (and recorded), service workers are blocked, and the
// Cloudflare tag gateway paths (/6ftv/…) are answered locally except for the
// tag script itself. BookingGood is mocked.
//
// In production Cloudflare's Google tag gateway rewrites HTML for browsers,
// adding a first-party G-BQWPYFTG6V tag at the top of <head>. The page-view
// conversions depend on it, so local runs inject the same snippet and serve
// the production /6ftv/ tag script.
//
// GTM-T7KDHVST loads on every page on its own queue (gtmDataLayer). Its
// copies of G-BQWPYFTG6V and AW-17840430561 are blocklisted. The direct
// gtag.js config keeps the page_path pin and the booking conversion.
// A page view must still not send an Ads conversion.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const BASE_ORIGIN = new URL(BASE_URL).origin;
const GATEWAY = "/6ftv/";
const ADS_LABEL = "x2DUCNSSlfMcEOG7_bpC";
const CLICK_TO_CALL_LABEL = "Vnw5CK6LvOAbEOG7_bpC";
const PAGE_VIEW_CONVERSION = /^ads_conversion_/;
const PRODUCTION_ORIGIN = "https://www.doubleyellowsquash.com";
const GATEWAY_SNIPPET =
  `<script>(function(w,i,g){w[g]=w[g]||[];if(typeof w[g].push=='function')w[g].push(i)})` +
  `(window,'G-BQWPYFTG6V','google_tags_first_party');</script><script async src="${GATEWAY}"></script>` +
  `<script>window.dataLayer = window.dataLayer || [];function gtag(){dataLayer.push(arguments);}` +
  `gtag('js', new Date());gtag('set', 'developer_id.dY2E1Nz', true);</script>`;
const MEASUREMENT_HOSTS = [
  "*.google-analytics.com",
  "analytics.google.com",
  "*.doubleclick.net",
  "www.google.com",
  "*.googleadservices.com",
  "googleadservices.com",
  "*.googlesyndication.com",
  "*.facebook.com",
  "*.facebook.net",
];

const MOCK_WIDGET = `<!doctype html><html><body>
<script>window.send = (m) => parent.postMessage(m, "*");</script>
</body></html>`;

let browser;

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: [`--host-resolver-rules=${MEASUREMENT_HOSTS.map((h) => `MAP ${h} 127.0.0.1`).join(", ")}`],
  });
});

after(async () => {
  await browser?.close();
});

function recordHit(hits, url, body) {
  const lines = body ? body.split("\r\n").filter(Boolean) : [""];
  for (const line of lines) {
    const params = new URLSearchParams(line);
    const get = (key) => params.get(key) ?? url.searchParams.get(key);
    hits.push({
      path: url.hostname + url.pathname,
      en: get("en"),
      label: get("label"),
      oid: get("oid"),
      gcs: get("gcs"),
      dl: get("dl") ?? get("url"),
    });
  }
}

async function newSession({ consent }) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const hits = [];
  const gtagConversions = [];
  const scripts = [];

  await context.exposeBinding("__recordGtagConversion", (_source, call) => {
    gtagConversions.push(call);
  });
  await context.addInitScript(() => {
    if (window.top !== window) return;
    const dataLayer = [];
    const push = Array.prototype.push;
    dataLayer.push = function (...items) {
      for (const item of items) {
        if (item && item[0] === "event" && item[1] === "conversion") {
          window.__recordGtagConversion({ ...(item[2] || {}) });
        }
      }
      return push.apply(this, items);
    };
    window.dataLayer = dataLayer;
  });
  if (consent === "granted") {
    await context.addInitScript(() => {
      localStorage.setItem(
        "cookieConsent",
        JSON.stringify({ essential: true, analytics: true, marketing: true }),
      );
    });
  }

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === "script") scripts.push(url.href);
    if (url.origin === BASE_ORIGIN) {
      if (url.pathname.startsWith(GATEWAY)) {
        if (url.pathname === GATEWAY && !url.search) {
          if (BASE_ORIGIN === PRODUCTION_ORIGIN) return route.continue();
          return route.fulfill({ response: await route.fetch({ url: `${PRODUCTION_ORIGIN}${GATEWAY}` }) });
        }
        recordHit(hits, url, request.postData());
        return route.fulfill({ status: 204, body: "" });
      }
      if (request.resourceType() === "document") {
        const response = await route.fetch();
        const html = await response.text();
        if (html.includes(`src="${GATEWAY}"`)) return route.fulfill({ response, body: html });
        return route.fulfill({ response, body: html.replace("<head>", `<head>${GATEWAY_SNIPPET}`) });
      }
      return route.continue();
    }
    if (
      url.hostname === "www.googletagmanager.com" &&
      ["/gtag/js", "/gtag/destination", "/gtm.js"].includes(url.pathname)
    ) {
      return route.continue();
    }
    if (url.hostname === "sport.bookinggood.net") {
      return route.fulfill({ status: 200, contentType: "text/html", body: MOCK_WIDGET });
    }
    recordHit(hits, url, request.postData());
    return route.fulfill({ status: 204, body: "" });
  });

  const page = await context.newPage();
  return { context, page, hits, gtagConversions, scripts };
}

const gtmScripts = (scripts) =>
  scripts.filter((src) => {
    const url = new URL(src);
    return url.hostname === "www.googletagmanager.com" && url.pathname === "/gtm.js";
  });

const pageViewConversions = (hits) =>
  hits.filter((h) => PAGE_VIEW_CONVERSION.test(h.en || "") || h.path.includes("/measurement/conversion"));

const pageViewPaths = (hits) =>
  hits.filter((h) => h.en === "page_view" && h.dl).map((h) => new URL(h.dl).pathname);

async function settle(page, ms = 4000) {
  await page.waitForTimeout(ms);
}

async function leave(page) {
  await settle(page, 2000);
  await page.goto("about:blank");
  await settle(page, 1500);
}

for (const consent of ["denied", "granted"]) {
  test(`page loads send no page-view conversions (consent ${consent})`, async () => {
    const { context, page, hits, scripts } = await newSession({ consent });
    const paths = ["/booking", "/booking/success", "/about", "/contact", "/en/booking"];
    let html = "";
    for (const path of paths) {
      await page.goto(`${BASE_URL}${path}`);
      await settle(page);
      html = await page.content();
    }
    await leave(page);

    assert.ok(scripts.some((src) => src === `${BASE_ORIGIN}${GATEWAY}`), "tag gateway script should load");
    const gtm = gtmScripts(scripts);
    assert.ok(gtm.length >= paths.length, "GTM-T7KDHVST should load on every full page load");
    assert.ok(gtm.every((src) => new URL(src).searchParams.get("id") === "GTM-T7KDHVST"));
    const consentAt = html.indexOf("ad_storage");
    const gtmAt = html.indexOf("gtm.js?id=GTM-T7KDHVST");
    assert.ok(consentAt !== -1 && gtmAt !== -1 && consentAt < gtmAt, "consent default is queued before gtm.js");
    assert.ok(html.includes("l=gtmDataLayer"), "GTM keeps its own queue so it does not take over gtag.js");
    assert.match(
      html,
      /gtm\.blocklist["']?\s*:\s*\[\s*["']googtag["']\s*,\s*["']dest_aw["']\s*,\s*["']rep["']\s*\]/,
      "duplicate Google tag types stay blocklisted",
    );
    assert.deepEqual(pageViewConversions(hits), []);
    const consentStates = new Set(hits.map((h) => h.gcs).filter(Boolean));
    assert.deepEqual([...consentStates], [consent === "granted" ? "G111" : "G100"]);
    const seen = new Set(pageViewPaths(hits));
    for (const path of paths) {
      assert.ok(seen.has(path), `Google tag should still send a page_view for ${path}`);
    }
    await context.close();
  });
}

test("in-app navigation sends no page-view conversions", async () => {
  const { context, page, hits, scripts } = await newSession({ consent: "granted" });
  await page.goto(`${BASE_URL}/`);
  await settle(page);
  for (const href of ["/about", "/contact", "/booking"]) {
    await page.locator(`a[href="${href}"]`).first().click();
    await page.waitForURL(new RegExp(`${href}$`));
    await settle(page);
  }
  // GA4 batches plain page_view hits; without a key event to force a flush the
  // last soft navigation's hit goes out on the batch timer.
  await settle(page, 8000);
  await leave(page);

  assert.deepEqual(pageViewConversions(hits), []);
  assert.ok(gtmScripts(scripts).some((src) => new URL(src).searchParams.get("id") === "GTM-T7KDHVST"));
  const seen = new Set(pageViewPaths(hits));
  for (const path of ["/", "/about", "/contact", "/booking"]) {
    assert.ok(seen.has(path), `Google tag should still send a page_view for ${path}`);
  }
  await context.close();
});

test("a saved BookingGood booking still sends exactly one court-booking conversion", async () => {
  const { context, page, hits, gtagConversions } = await newSession({ consent: "granted" });
  await page.goto(`${BASE_URL}/booking`);
  const frame = await (async () => {
    for (let i = 0; i < 100; i += 1) {
      const f = page.frames().find((fr) => fr.url().startsWith("https://sport.bookinggood.net"));
      if (f) return f;
      await page.waitForTimeout(100);
    }
    throw new Error("BookingGood iframe did not load");
  })();
  await frame.waitForFunction(() => typeof window.send === "function");
  await settle(page, 2000);
  await frame.evaluate(() =>
    window.send({
      source: "bookinggood",
      version: 1,
      type: "bg:booking-created",
      payload: { bookingId: "48213", redirectUrl: "https://www.doubleyellowsquash.com/booking/success" },
    }),
  );
  await page.waitForURL(/\/booking\/success\?booking_id=48213$/);
  await settle(page);
  await leave(page);

  assert.deepEqual(
    gtagConversions.map(({ send_to, transaction_id }) => ({ send_to, transaction_id })),
    [{ send_to: `AW-17840430561/${ADS_LABEL}`, transaction_id: "48213" }],
  );
  const adsHits = hits.filter((h) => h.label === ADS_LABEL);
  assert.ok(adsHits.length > 0, "court booking conversion request should be sent");
  assert.ok(adsHits.every((h) => h.oid === "48213"), "court booking requests carry the booking id");
  assert.equal(hits.some((h) => h.label === CLICK_TO_CALL_LABEL), false, "a booking must not use the click-to-call label");
  assert.deepEqual(pageViewConversions(hits), []);
  await context.close();
});
