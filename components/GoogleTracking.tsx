import Script from "next/script";
import {
  ADS_BOOKING_CONVERSION,
  ADS_CLICK_TO_CALL_CONVERSION,
  ADS_ID,
  COOKIE_CONSENT_STORAGE_KEY,
  GA_MEASUREMENT_ID,
  GTM_DUPLICATE_TAG_TYPES,
  GTM_ID,
} from "@/lib/tracking";

/**
 * Consent Mode v2, then the Google tags, then GTM.
 *
 * One `beforeInteractive` script runs before hydration. It queues the denied
 * default (and a stored choice, if any) on dataLayer before it inserts
 * gtag.js. A separate loader can be preloaded and race ahead of that
 * command, so gtag.js is inserted from this same script.
 *
 * `page_path` is pinned to "/": the remote AW-17840430561 Google tag has
 * Ads-created rules that turn page_view on paths starting with /booking,
 * /about or /contact into Ads conversions (Book appointment, About Us,
 * Contact Us), and those rules read page_path. GA4 reports use
 * page_location, which stays real. Booking conversions come only from
 * gtag_report_booking_complete and use the Court booking confirmed label.
 * A click on a tel: link uses the Click to call label, not the booking one.
 *
 * The Google tag library is /gtag/destination?id=AW-17840430561.
 * /gtag/js?id=AW-17840430561 now returns a 404, so it never installs.
 *
 * GTM-T7KDHVST loads on every page from its own queue, `gtmDataLayer`,
 * after that library's load. The published container also configures
 * G-BQWPYFTG6V and AW-17840430561. Its Google tag ignores the page_path
 * pin when Cloudflare's tag gateway (/6ftv/) is on the page, so those tag
 * types are blocklisted and the direct config stays the one that sends
 * them. Sharing `dataLayer` with GTM lets the container take over later
 * gtag commands. Consent is copied onto `gtmDataLayer` before gtm.js.
 * The gateway snippet calls gtag('js') first, so consent and the pin are
 * moved ahead of that call. Client navigations send page_view with the
 * real page_location and the pinned page_path.
 *
 * Uses next/script — a raw <script> in a React tree crashes Next.js 16
 * client render.
 */
const consentAndTags = `
  window.dataLayer = window.dataLayer || [];
  function gtag(){window.dataLayer.push(arguments);}
  window.gtag = gtag;
  gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied'
  });
  var ads = 'denied';
  var analytics = 'denied';
  try {
    var raw = localStorage.getItem('${COOKIE_CONSENT_STORAGE_KEY}');
    if (raw) {
      var saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        analytics = saved.analytics ? 'granted' : 'denied';
        ads = saved.marketing ? 'granted' : 'denied';
      }
    }
  } catch (e) {}
  if (ads === 'granted' || analytics === 'granted') {
    gtag('consent', 'update', {
      ad_storage: ads,
      ad_user_data: ads,
      ad_personalization: ads,
      analytics_storage: analytics
    });
  }
  gtag('set', 'ads_data_redaction', ads !== 'granted');
  gtag('set', 'url_passthrough', true);
  gtag('set', 'page_path', '/');
  gtag('js', new Date());
  gtag('config', '${ADS_ID}');
  gtag('config', '${GA_MEASUREMENT_ID}');
  (function () {
    var dl = window.dataLayer, early = [], rest = [], i, item, cmd;
    for (i = 0; i < dl.length; i++) {
      item = dl[i];
      cmd = item && item[0];
      if (cmd === 'consent' || cmd === 'set') early.push(item);
      else rest.push(item);
    }
    dl.splice(0, dl.length);
    for (i = 0; i < early.length; i++) dl.push(early[i]);
    for (i = 0; i < rest.length; i++) dl.push(rest[i]);
  })();
  var lastTrackedPath = location.pathname + location.search;
  function trackSpaPageView() {
    var path = location.pathname + location.search;
    if (path === lastTrackedPath) return;
    lastTrackedPath = path;
    gtag('event', 'page_view', { page_location: location.href, page_path: '/' });
  }
  var historyPush = history.pushState;
  history.pushState = function () {
    var result = historyPush.apply(history, arguments);
    trackSpaPageView();
    return result;
  };
  var historyReplace = history.replaceState;
  history.replaceState = function () {
    var result = historyReplace.apply(history, arguments);
    trackSpaPageView();
    return result;
  };
  window.addEventListener('popstate', trackSpaPageView);
  window.gtag_report_booking_complete = function (bookingId) {
    if (!bookingId) return false;
    var id = String(bookingId).trim();
    if (!id || /^(qa|test)[-_]/i.test(id)) return false;
    gtag('event', 'conversion', {
      send_to: '${ADS_BOOKING_CONVERSION}',
      value: 1.0,
      currency: 'EUR',
      transaction_id: id
    });
    return true;
  };
  document.addEventListener('click', function (event) {
    var el = event.target;
    while (el && el !== document) {
      if (el.tagName === 'A') {
        var href = el.getAttribute('href') || '';
        if (href.slice(0, 4).toLowerCase() === 'tel:') {
          var followed = false;
          var follow = function () {
            if (followed) return;
            followed = true;
            window.location.href = href;
          };
          gtag('event', 'conversion', {
            send_to: '${ADS_CLICK_TO_CALL_CONVERSION}',
            value: 1.0,
            currency: 'EUR',
            event_callback: follow
          });
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
            event.preventDefault();
            window.setTimeout(follow, 2000);
          }
          return;
        }
      }
      el = el.parentNode;
    }
  }, true);
  window.gtmDataLayer = window.gtmDataLayer || [];
  window.gtmDataLayer.push({'gtm.blocklist':${JSON.stringify([...GTM_DUPLICATE_TAG_TYPES])}});
  function gtmGtag(){window.gtmDataLayer.push(arguments);}
  gtmGtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied'
  });
  if (ads === 'granted' || analytics === 'granted') {
    gtmGtag('consent', 'update', {
      ad_storage: ads,
      ad_user_data: ads,
      ad_personalization: ads,
      analytics_storage: analytics
    });
  }
  gtmGtag('set', 'ads_data_redaction', ads !== 'granted');
  gtmGtag('set', 'url_passthrough', true);
  window.gtmDataLayer.push({'gtm.start': new Date().getTime(), event: 'gtm.js'});
  var gtmStarted = false;
  function startGtm() {
    if (gtmStarted) return;
    gtmStarted = true;
    var gtmScript = document.createElement('script');
    gtmScript.async = true;
    gtmScript.src = 'https://www.googletagmanager.com/gtm.js?id=${GTM_ID}&l=gtmDataLayer';
    document.head.appendChild(gtmScript);
  }
  var gtagScript = document.createElement('script');
  gtagScript.async = true;
  gtagScript.src = 'https://www.googletagmanager.com/gtag/destination?id=${ADS_ID}';
  gtagScript.onload = startGtm;
  gtagScript.onerror = startGtm;
  document.head.appendChild(gtagScript);
`
  .replace(/\s+/g, " ")
  .trim();

export default function GoogleTracking() {
  return (
    <Script
      id="google-consent-default"
      strategy="beforeInteractive"
      dangerouslySetInnerHTML={{ __html: consentAndTags }}
    />
  );
}
