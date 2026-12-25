import { NextResponse } from "next/server";

/*
 * Tells a browser to keep to HTTPS at this address for a year, where this installation's own
 * address is HTTPS.
 *
 * It is decided here, when a request is answered, and not with the other instructions in
 * next.config.ts. Those are fixed when OSMLS is built, and it is built before it knows its
 * address: the image is made with a stand-in address on plain HTTP, and the real one is given
 * when it is started. Asked at build time, this would never be sent.
 *
 * Sent with every answer, files included. A browser heeds it only over HTTPS.
 */
export function proxy() {
  const response = NextResponse.next();
  if ((process.env.BETTER_AUTH_URL ?? "").startsWith("https://")) response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}
