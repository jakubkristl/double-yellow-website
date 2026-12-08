import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  META_CAPI_EVENTS_URL,
  META_CAPI_PIXEL_ID,
  bookingMetaEventId,
  handleMetaCapiRequest,
  hashMetaEmail,
  hashMetaPhone,
  metaPixelArguments,
  normalizeMetaEmail,
  normalizeMetaPhone,
} from "../lib/meta-capi.ts";

const TOKEN = "test-token-not-a-real-secret";
const HOST = "www.doubleyellowsquash.com";
const PAGE = `https://${HOST}/booking?fbclid=IwAR0test`;
const NOW = 1_700_000_000_000;

function incoming(body, headers = {}) {
  return new Request(`https://${HOST}/api/meta/events`, {
    method: "POST",
    headers: {
      origin: `https://${HOST}`,
      "user-agent": "Mozilla/5.0 MetaCapiTest",
      "cf-connecting-ip": "203.0.113.8",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const schedule = {
  eventName: "Schedule",
  eventId: "schedule:48213",
  eventSourceUrl: PAGE,
  marketingConsent: true,
  email: "  Test@Example.com ",
  phone: "0891234567",
  fbp: "fb.1.1700000000000.1116446470",
  fbc: "fb.1.1700000000000.IwAR0test",
  customData: {
    content_name: "Court booking",
    value: 1,
    currency: "EUR",
    order_id: "48213",
    ignored: "nope",
  },
};

async function posted(overrides = {}, headers = {}, env = {}) {
  const calls = [];
  const response = await handleMetaCapiRequest(incoming(overrides.body ?? schedule, headers), {
    now: () => NOW,
    env: {
      accessToken: TOKEN,
      testEventCode: "",
      ...env,
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response("{}", { status: overrides.status ?? 200 });
    },
  });
  return { response, calls, json: await response.json() };
}

test("pixel id in the browser and the Conversions API URL are the same dataset", () => {
  const tracking = readFileSync(new URL("../lib/tracking.ts", import.meta.url), "utf8");
  assert.match(tracking, /export const META_PIXEL_ID = META_CAPI_PIXEL_ID/);
  assert.equal(META_CAPI_PIXEL_ID, "802605438807678");
  assert.equal(
    META_CAPI_EVENTS_URL,
    "https://graph.facebook.com/v21.0/802605438807678/events",
  );
});

test("booking pixel call and server event share event name and event id", () => {
  const eventId = bookingMetaEventId("48213");
  const args = metaPixelArguments(
    "Schedule",
    { value: 1, currency: "EUR", order_id: "48213", content_name: "Court booking" },
    eventId,
  );
  assert.equal(eventId, "schedule:48213");
  assert.deepEqual(args[0], "track");
  assert.equal(args[1], "Schedule");
  assert.equal(args[3].eventID, eventId);
  assert.notEqual(args[2].eventID, eventId);
});

test("email and phone are normalized before SHA-256", async () => {
  assert.equal(normalizeMetaEmail("  Test@Example.com "), "test@example.com");
  assert.equal(normalizeMetaPhone("0891234567"), "359891234567");
  assert.equal(normalizeMetaPhone("+359 89 123 4567"), "359891234567");
  assert.equal(
    await hashMetaEmail("Test@Example.com"),
    "973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b",
  );
  assert.equal(
    await hashMetaPhone("089 123 4567"),
    "ba235f6ee9d2b6a7984683e30007f31a53f846bc085299d217c1dfe80016be58",
  );
  assert.equal(await hashMetaEmail("not-an-email"), undefined);
  assert.equal(await hashMetaPhone("123"), undefined);
});

test("a consented Schedule is sent once with match data and the token stays off the response", async () => {
  const { response, calls, json } = await posted({
    body: schedule,
  }, {}, { testEventCode: "TEST12345" });

  assert.equal(response.status, 200);
  assert.deepEqual(json, { ok: true, sent: true });
  assert.equal(JSON.stringify(json).includes(TOKEN), false);
  assert.equal(calls.length, 1);

  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, META_CAPI_EVENTS_URL);
  assert.equal(url.searchParams.get("access_token"), TOKEN);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.test_event_code, "TEST12345");
  assert.equal(body.data.length, 1);
  const event = body.data[0];
  assert.equal(event.event_name, "Schedule");
  assert.equal(event.event_id, "schedule:48213");
  assert.equal(event.action_source, "website");
  assert.equal(event.event_source_url, PAGE);
  assert.equal(event.event_time, 1700000000);
  assert.equal(event.user_data.client_ip_address, "203.0.113.8");
  assert.equal(event.user_data.client_user_agent, "Mozilla/5.0 MetaCapiTest");
  assert.equal(event.user_data.fbp, schedule.fbp);
  assert.equal(event.user_data.fbc, schedule.fbc);
  assert.equal(
    event.user_data.em,
    "973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b",
  );
  assert.equal(
    event.user_data.ph,
    "ba235f6ee9d2b6a7984683e30007f31a53f846bc085299d217c1dfe80016be58",
  );
  assert.equal(JSON.stringify(event).includes("Test@Example.com"), false);
  assert.equal(JSON.stringify(event).includes("0891234567"), false);
  assert.deepEqual(event.custom_data, {
    content_name: "Court booking",
    value: 1,
    currency: "EUR",
    order_id: "48213",
  });
});

test("Cloudflare client IP wins over a forwarded-for address", async () => {
  const { calls } = await posted({
    body: schedule,
  }, {
    "cf-connecting-ip": "2001:db8::8",
    "x-forwarded-for": "198.51.100.4, 10.0.0.1",
  });
  const event = JSON.parse(calls[0].init.body).data[0];
  assert.equal(event.user_data.client_ip_address, "2001:db8::8");
});

test("missing token, missing consent, and a foreign origin do not call Meta", async () => {
  const quiet = await posted({ body: schedule }, {}, { accessToken: "  " });
  assert.deepEqual(quiet.json, { ok: true, sent: false });
  assert.equal(quiet.calls.length, 0);

  const denied = await posted({ body: { ...schedule, marketingConsent: false } });
  assert.equal(denied.response.status, 400);
  assert.equal(denied.json.error, "consent_required");
  assert.equal(denied.calls.length, 0);

  const foreign = await posted({}, { origin: "https://evil.example" });
  assert.equal(foreign.response.status, 403);
  assert.equal(foreign.calls.length, 0);

  const otherEvent = await posted({ body: { ...schedule, eventName: "AddToCart" } });
  assert.equal(otherEvent.response.status, 400);
  assert.equal(otherEvent.calls.length, 0);

  const purchase = await posted({ body: { ...schedule, eventName: "Purchase", eventId: "purchase:48213" } });
  assert.equal(purchase.response.status, 400);
  assert.equal(purchase.json.error, "invalid_event");
  assert.equal(purchase.calls.length, 0);
});

test("a Meta error is swallowed and the token is not logged", async () => {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    const failed = await posted({ body: schedule, status: 500 });
    assert.deepEqual(failed.json, { ok: true, sent: false });
    const thrown = await handleMetaCapiRequest(incoming(schedule), {
      now: () => NOW,
      env: { accessToken: TOKEN, testEventCode: "" },
      fetchImpl: async () => {
        throw new Error(`network ${META_CAPI_EVENTS_URL}?access_token=${TOKEN}`);
      },
    });
    assert.deepEqual(await thrown.json(), { ok: true, sent: false });
  } finally {
    console.error = original;
  }
  const logged = errors.join("\n");
  assert.equal(logged.includes(TOKEN), false);
  assert.match(logged, /access_token=redacted/);
});
