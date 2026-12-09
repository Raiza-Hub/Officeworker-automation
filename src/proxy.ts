import { getSessionCookie } from "better-auth/cookies";
import { NextRequest, NextResponse } from "next/server";

// Optimistic redirect gate: checks session-cookie existence only (never a
// security boundary — Convex functions validate the JWT on every request).
// Signed-out visitors land on /sign-in; signed-in users skip it.
export function proxy(request: NextRequest) {
  const hasSessionCookie = getSessionCookie(request);

  if (request.nextUrl.pathname === "/sign-in") {
    if (hasSessionCookie) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (!hasSessionCookie) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Everything except the auth API, Next internals, and static assets.
    "/((?!api/auth|design-preview|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
