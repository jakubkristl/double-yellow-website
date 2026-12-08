import { handleMetaCapiRequest } from "@/lib/meta-capi";

export const dynamic = "force-dynamic";

/**
 * Server-side Meta events. META_CAPI_ACCESS_TOKEN is read here and is never
 * returned to the browser. An empty token makes the call a no-op.
 */
export async function POST(request: Request) {
  return handleMetaCapiRequest(request, {
    env: {
      accessToken: process.env.META_CAPI_ACCESS_TOKEN ?? "",
      testEventCode: process.env.META_CAPI_TEST_EVENT_CODE ?? "",
    },
  });
}
