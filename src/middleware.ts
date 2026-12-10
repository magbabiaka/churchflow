import { NextResponse, type NextRequest } from "next/server";

// Pass the page path to server layouts (they can't read it otherwise), so the app layout can
// hold someone on /welcome until they've set a new password.
export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-pathname", req.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!api|_next/static|_next/image|brand|fonts|favicon|manifest|icon).*)"] };
