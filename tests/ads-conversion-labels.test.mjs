import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const tracking = readFileSync(new URL("../lib/tracking.ts", import.meta.url), "utf8");
const google = readFileSync(new URL("../components/GoogleTracking.tsx", import.meta.url), "utf8");

function label(source, name) {
  const match = source.match(new RegExp(`export const ${name} = "([^"]+)"`));
  assert.ok(match, name);
  return match[1];
}

test("court bookings and phone clicks use different Google Ads labels", () => {
  const booking = label(tracking, "ADS_BOOKING_CONVERSION_LABEL");
  const call = label(tracking, "ADS_CLICK_TO_CALL_LABEL");
  assert.equal(booking, "x2DUCNSSlfMcEOG7_bpC");
  assert.equal(booking.codePointAt(8), 0x6c);
  assert.equal(call, "Vnw5CK6LvOAbEOG7_bpC");
  assert.equal(booking === call, false);
  assert.equal(tracking.includes("x2DUCNSS1fMcEOG7_bpC"), false);
  assert.match(google, /send_to: '\$\{ADS_BOOKING_CONVERSION\}'/);
  assert.match(google, /send_to: '\$\{ADS_CLICK_TO_CALL_CONVERSION\}'/);
  assert.match(google, /href\.slice\(0, 4\)\.toLowerCase\(\) === 'tel:'/);
});
