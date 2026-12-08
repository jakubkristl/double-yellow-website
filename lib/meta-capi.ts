/**
 * Shared Meta Conversions API helpers.
 * The browser pixel and this server call deduplicate when event_name and
 * event_id match. The pixel id is the Events Manager dataset.
 */
export const META_CAPI_PIXEL_ID = "802605438807678";
export const META_CAPI_EVENTS_URL = `https://graph.facebook.com/v21.0/${META_CAPI_PIXEL_ID}/events`;

/** Events this site is allowed to send. Anything else is rejected. */
export const META_CAPI_EVENT_NAMES = ["Lead", "Schedule", "Purchase"] as const;
export type MetaCapiEventName = (typeof META_CAPI_EVENT_NAMES)[number];

const EVENT_ID_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;
const META_BROWSER_ID_PATTERN = /^fb\.\d+\.[\w.-]{1,220}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createMetaEventId(): string {
  return crypto.randomUUID();
}

export function bookingMetaEventId(
  eventName: "Schedule" | "Purchase",
  bookingId: string,
): string {
  return `${eventName.toLowerCase()}:${bookingId}`;
}

/**
 * fbq options. eventID must be the 4th argument. Putting it in the 3rd
 * argument would send it as event data and Meta would not use it to deduplicate.
 */
export function metaPixelArguments(
  eventName: string,
  params: Record<string, unknown> | undefined,
  eventId: string,
): [string, string, Record<string, unknown>, { eventID: string }] {
  return ["track", eventName, params ?? {}, { eventID: eventId }];
}

export function normalizeMetaEmail(email: string): string | undefined {
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length > 200 || !EMAIL_PATTERN.test(normalized)) {
    return undefined;
  }
  return normalized;
}

/**
 * Meta's phone hash: digits only, country code included, no leading zeros.
 * Bulgarian numbers written as 0XXXXXXXXX are rewritten to 359XXXXXXXXX.
 */
export function normalizeMetaPhone(phone: string): string | undefined {
  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }
  if (digits.startsWith("0") && digits.length === 10) {
    digits = `359${digits.slice(1)}`;
  }
  digits = digits.replace(/^0+/, "");
  if (digits.length < 8 || digits.length > 15) {
    return undefined;
  }
  return digits;
}

export function isMetaBrowserId(value: string): boolean {
  return value.length <= 250 && META_BROWSER_ID_PATTERN.test(value);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function hashMetaEmail(email: string | undefined): Promise<string | undefined> {
  const normalized = email ? normalizeMetaEmail(email) : undefined;
  return normalized ? sha256Hex(normalized) : undefined;
}

export async function hashMetaPhone(phone: string | undefined): Promise<string | undefined> {
  const normalized = phone ? normalizeMetaPhone(phone) : undefined;
  return normalized ? sha256Hex(normalized) : undefined;
}

export type MetaCustomData = {
  content_name?: string;
  currency?: string;
  value?: number;
  order_id?: string;
};

export function sanitizeMetaCustomData(input: unknown): MetaCustomData | undefined {
  if (!input || typeof input !== "object") {
    return undefined;
  }
  const source = input as Record<string, unknown>;
  const custom: MetaCustomData = {};

  if (typeof source.content_name === "string") {
    const name = source.content_name.trim().slice(0, 200);
    if (name) custom.content_name = name;
  }
  if (typeof source.currency === "string" && /^[A-Z]{3}$/.test(source.currency)) {
    custom.currency = source.currency;
  }
  if (
    typeof source.value === "number" &&
    Number.isFinite(source.value) &&
    source.value >= 0 &&
    source.value <= 1_000_000
  ) {
    custom.value = source.value;
  }
  if (typeof source.order_id === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(source.order_id)) {
    custom.order_id = source.order_id;
  }

  return Object.keys(custom).length > 0 ? custom : undefined;
}

export type MetaCapiUserData = {
  client_ip_address?: string;
  client_user_agent?: string;
  fbp?: string;
  fbc?: string;
  em?: string;
  ph?: string;
};

export type MetaCapiServerEvent = {
  event_name: MetaCapiEventName;
  event_time: number;
  event_id: string;
  action_source: "website";
  event_source_url: string;
  user_data: MetaCapiUserData;
  custom_data?: MetaCustomData;
};

export function isMetaCapiEventName(value: string): value is MetaCapiEventName {
  return (META_CAPI_EVENT_NAMES as readonly string[]).includes(value);
}

export function clientIpFromHeaders(headers: Headers): string | undefined {
  const candidates = [
    headers.get("cf-connecting-ip"),
    headers.get("x-forwarded-for")?.split(",")[0],
  ];
  for (const candidate of candidates) {
    const ip = candidate?.trim() ?? "";
    if (ip && isIpAddress(ip)) {
      return ip;
    }
  }
  return undefined;
}

function isIpAddress(value: string): boolean {
  if (value.length > 64 || /[\s;]/.test(value)) {
    return false;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
    return value.split(".").every((part) => Number(part) <= 255);
  }
  return /^[0-9a-fA-F:]+$/.test(value) && value.includes(":");
}

export function requestHost(request: Request): string {
  const fromHeader = request.headers.get("host")?.trim().toLowerCase();
  if (fromHeader) {
    return fromHeader;
  }
  try {
    return new URL(request.url).host.toLowerCase();
  } catch {
    return "";
  }
}

export function sameSiteRequest(request: Request): boolean {
  const host = requestHost(request);
  if (!host) {
    return false;
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "same-origin" || fetchSite === "none") {
    return true;
  }
  const referer = request.headers.get("referer");
  if (!referer) {
    return false;
  }
  try {
    return new URL(referer).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

const MAX_BODY_CHARS = 8_000;

export type MetaCapiEnv = {
  accessToken: string;
  testEventCode: string;
};

export type MetaCapiHandlerDeps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  env: MetaCapiEnv;
};

type ClientPayload = {
  eventName?: unknown;
  eventId?: unknown;
  eventSourceUrl?: unknown;
  marketingConsent?: unknown;
  customData?: unknown;
  email?: unknown;
  phone?: unknown;
  fbp?: unknown;
  fbc?: unknown;
};

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status });
}

function asShortString(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) {
    return undefined;
  }
  return trimmed;
}

/**
 * Browser → our server → Meta.
 * No-ops when the access token is empty, and never sends without marketing
 * consent. The token is not included in the response.
 */
export async function handleMetaCapiRequest(
  request: Request,
  deps: MetaCapiHandlerDeps,
): Promise<Response> {
  if (!sameSiteRequest(request)) {
    return json(403, { ok: false, error: "forbidden" });
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) {
    return json(400, { ok: false, error: "invalid_payload" });
  }

  let payload: ClientPayload;
  try {
    payload = JSON.parse(raw) as ClientPayload;
  } catch {
    return json(400, { ok: false, error: "invalid_json" });
  }

  if (payload.marketingConsent !== true) {
    return json(400, { ok: false, error: "consent_required" });
  }

  const eventName = typeof payload.eventName === "string" ? payload.eventName : "";
  const eventId = typeof payload.eventId === "string" ? payload.eventId : "";
  const host = requestHost(request);
  const eventSourceUrl =
    typeof payload.eventSourceUrl === "string"
      ? eventSourceUrlForHost(payload.eventSourceUrl, host)
      : undefined;

  if (!isMetaCapiEventName(eventName) || !EVENT_ID_PATTERN.test(eventId) || !eventSourceUrl) {
    return json(400, { ok: false, error: "invalid_event" });
  }

  const accessToken = deps.env.accessToken.trim();
  if (!accessToken) {
    return json(200, { ok: true, sent: false });
  }

  const userAgent = request.headers.get("user-agent")?.trim().slice(0, 512) || undefined;
  const email = asShortString(payload.email, 200);
  const phone = asShortString(payload.phone, 40);
  const fbp = asShortString(payload.fbp, 250);
  const fbc = asShortString(payload.fbc, 250);
  const [em, ph] = await Promise.all([hashMetaEmail(email), hashMetaPhone(phone)]);
  const clientIp = clientIpFromHeaders(request.headers);

  const userData: MetaCapiUserData = {};
  if (clientIp) userData.client_ip_address = clientIp;
  if (userAgent) userData.client_user_agent = userAgent;
  if (fbp && isMetaBrowserId(fbp)) userData.fbp = fbp;
  if (fbc && isMetaBrowserId(fbc)) userData.fbc = fbc;
  if (em) userData.em = em;
  if (ph) userData.ph = ph;

  const event: MetaCapiServerEvent = {
    event_name: eventName,
    event_time: Math.floor((deps.now ? deps.now() : Date.now()) / 1000),
    event_id: eventId,
    action_source: "website",
    event_source_url: eventSourceUrl,
    user_data: userData,
  };
  const customData = sanitizeMetaCustomData(payload.customData);
  if (customData) {
    event.custom_data = customData;
  }

  const body: { data: MetaCapiServerEvent[]; test_event_code?: string } = {
    data: [event],
  };
  const testEventCode = deps.env.testEventCode.trim();
  if (testEventCode) {
    body.test_event_code = testEventCode.slice(0, 64);
  }

  const url = new URL(META_CAPI_EVENTS_URL);
  url.searchParams.set("access_token", accessToken);

  try {
    const fetchImpl = deps.fetchImpl ?? fetch;
    const response = await fetchImpl(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.error("meta.capi_failed", response.status);
      return json(200, { ok: true, sent: false });
    }
    return json(200, { ok: true, sent: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "fetch_failed";
    console.error(
      "meta.capi_failed",
      message.replace(/access_token=[^&\s]+/gi, "access_token=redacted").slice(0, 200),
    );
    return json(200, { ok: true, sent: false });
  }
}

export function eventSourceUrlForHost(raw: string, host: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return undefined;
  }
  if (url.host.toLowerCase() !== host.toLowerCase()) {
    return undefined;
  }
  const href = url.toString();
  return href.length <= 2000 ? href : undefined;
}
