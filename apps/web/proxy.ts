import { type NextRequest, NextResponse } from "next/server";
import { FRIENDBOT, MAINNET_HORIZON, net } from "@/lib/net";

/** Scripts run only with this request's nonce, and the page may only call Stellar and itself. */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const reach = [...new Set([MAINNET_HORIZON, net.horizonUrl, net.rpcUrl, ...(net.name === "testnet" ? [FRIENDBOT] : [])].map((u) => new URL(u).origin))];
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // The wallet picker writes its own style tags, so inline styles stay allowed.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://stellar.creit.tech",
    "font-src 'self'",
    "media-src 'self'",
    `connect-src 'self' ${reach.join(" ")}`,
    "frame-src https://albedo.link",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = {
  matcher: [{ source: "/((?!api|_next/static|_next/image|favicon|icon|videos).*)" }],
};
