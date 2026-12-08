// Browser check for Meta browser + server events.
// Runs with the other conversion tests against a built site (BASE_URL).
// Facebook and the leads mailbox are never contacted.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const BASE_ORIGIN = new URL(BASE_URL).origin;
const BOOKING_GOOD_ORIGIN = "https://sport.bookinggood.net";

const MOCK_WIDGET = `<!doctype html><html><body>
<script>window.send = (m) => parent.postMessage(m, "*");</script>
</body></html>`;

const bookingCreated = (bookingId) => ({
  source: "bookinggood",
  version: 1,
  type: "bg:booking-created",
  payload: {
    bookingId,
    redirectUrl: "https://www.doubleyellowsquash.com/booking/success",
  },
});

let browser;

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
  });
});

after(async () => {
  await browser?.close();
});

async function session({ marketing }) {
  const context = await browser.newContext();
  const capi = [];
  await context.addInitScript(
    ({ granted }) => {
      if (granted) {
        localStorage.setItem(
          "cookieConsent",
          JSON.stringify({ essential: true, analytics: true, marketing: true }),
        );
      }
      window.open = () => null;
    },
    { granted: marketing },
  );
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === BASE_ORIGIN && url.pathname === "/api/meta/events") {
      capi.push(JSON.parse(route.request().postData() || "{}"));
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, sent: false }),
      });
    }
    if (url.origin === BASE_ORIGIN && url.pathname === "/api/leads") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, emailed: false }),
      });
    }
    if (url.origin === BASE_ORIGIN) {
      return route.continue();
    }
    if (url.origin === BOOKING_GOOD_ORIGIN) {
      return route.fulfill({ status: 200, contentType: "text/html", body: MOCK_WIDGET });
    }
    return route.abort();
  });
  const page = await context.newPage();
  return { context, page, capi };
}

async function embedFrame(page) {
  for (let i = 0; i < 100; i += 1) {
    const frame = page
      .frames()
      .find((candidate) => candidate !== page.mainFrame() && candidate.url().startsWith(BOOKING_GOOD_ORIGIN));
    if (frame) {
      await frame.waitForFunction(() => typeof window.send === "function");
      return frame;
    }
    await page.waitForTimeout(100);
  }
  throw new Error("BookingGood iframe did not load");
}

async function waitForCount(page, capi, count) {
  for (let i = 0; i < 40 && capi.length < count; i += 1) {
    await page.waitForTimeout(100);
  }
}

test("without marketing consent a booking still completes and no server event is sent", async () => {
  const { context, page, capi } = await session({ marketing: false });
  await page.goto(`${BASE_URL}/booking`);
  const frame = await embedFrame(page);
  await frame.evaluate((message) => window.send(message), bookingCreated("59002"));
  await page.waitForURL(/\/booking\/success\?booking_id=59002$/);
  await page.waitForTimeout(500);
  assert.deepEqual(capi, []);
  await context.close();
});

test("a consented booking sends Schedule and Purchase with the pixel's event id", async () => {
  const { context, page, capi } = await session({ marketing: true });
  await page.goto(`${BASE_URL}/booking?fbclid=IwAR0browser`);
  await page.waitForFunction(() => typeof window.fbq === "function");
  const frame = await embedFrame(page);
  await frame.evaluate((message) => window.send(message), bookingCreated("59001"));
  await page.waitForURL(/\/booking\/success\?booking_id=59001$/);
  await waitForCount(page, capi, 2);

  const names = capi.map((event) => event.eventName).sort();
  assert.deepEqual(names, ["Purchase", "Schedule"]);
  for (const event of capi) {
    assert.equal(event.marketingConsent, true);
    assert.equal(event.customData.currency, "EUR");
    assert.equal(event.customData.value, 1);
    assert.equal(event.customData.order_id, "59001");
    assert.equal(event.eventSourceUrl.includes("/booking"), true);
    assert.equal(event.fbc, `fb.1.${event.fbc.split(".")[2]}.IwAR0browser`);
    assert.match(event.eventId, new RegExp(`^${event.eventName.toLowerCase()}:59001$`));
  }

  const pixelEvents = await page.evaluate(() =>
    (window.fbq.queue || [])
      .filter((call) => call[0] === "track" && (call[1] === "Schedule" || call[1] === "Purchase"))
      .map((call) => ({ name: call[1], eventID: call[3] && call[3].eventID, currency: call[2].currency })),
  );
  assert.equal(pixelEvents.length, 2);
  for (const pixelEvent of pixelEvents) {
    const serverEvent = capi.find((event) => event.eventName === pixelEvent.name);
    assert.equal(serverEvent.eventId, pixelEvent.eventID);
    assert.equal(pixelEvent.currency, "EUR");
  }
  await context.close();
});

test("a consented intro enquiry sends Lead with the email and the same event id", async () => {
  const { context, page, capi } = await session({ marketing: true });
  await page.goto(`${BASE_URL}/contact`);
  await page.waitForFunction(() => typeof window.fbq === "function");
  await page.locator('input[name="email"]').fill("Test@Example.com");
  await page.locator("form.lead-form button[type=submit]").click();
  await waitForCount(page, capi, 1);

  assert.equal(capi.length, 1);
  assert.equal(capi[0].eventName, "Lead");
  assert.equal(capi[0].marketingConsent, true);
  assert.equal(capi[0].email, "Test@Example.com");
  assert.equal(capi[0].customData.currency, "EUR");
  assert.equal(capi[0].customData.value, 1);
  assert.equal(capi[0].customData.content_name, "intro_lesson_whatsapp");

  const pixelLead = await page.evaluate(() => {
    const call = (window.fbq.queue || []).find((item) => item[0] === "track" && item[1] === "Lead");
    return call ? { eventID: call[3] && call[3].eventID } : null;
  });
  assert.ok(pixelLead);
  assert.equal(capi[0].eventId, pixelLead.eventID);
  await context.close();
});

test("English booking and enquiry use the same server events", async () => {
  const { context, page, capi } = await session({ marketing: true });
  await page.goto(`${BASE_URL}/en/booking`);
  await page.waitForFunction(() => typeof window.fbq === "function");
  const frame = await embedFrame(page);
  await frame.evaluate((message) => window.send(message), bookingCreated("59003"));
  await page.waitForURL(/\/en\/booking\/success\?booking_id=59003$/);
  await waitForCount(page, capi, 2);
  assert.deepEqual(capi.map((event) => event.eventName).sort(), ["Purchase", "Schedule"]);

  await page.goto(`${BASE_URL}/en/contact`);
  await page.waitForFunction(() => typeof window.fbq === "function");
  await page.locator('input[name="email"]').fill("en@example.com");
  await page.locator("form.lead-form button[type=submit]").click();
  await waitForCount(page, capi, 3);
  const lead = capi.find((event) => event.eventName === "Lead" && event.email === "en@example.com");
  assert.ok(lead);
  assert.equal(lead.eventSourceUrl.includes("/en/contact"), true);
  await context.close();
});

test("an enquiry without marketing consent does not call the server", async () => {
  const { context, page, capi } = await session({ marketing: false });
  await page.goto(`${BASE_URL}/contact`);
  await page.locator('input[name="email"]').fill("Test@Example.com");
  await page.locator("form.lead-form button[type=submit]").click();
  await page.waitForTimeout(500);
  assert.deepEqual(capi, []);
  await context.close();
});
