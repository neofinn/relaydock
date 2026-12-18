import { NextResponse, type NextRequest } from "next/server";

/** Redirect page requests without a session cookie to /login. API routes enforce auth themselves. */
export function proxy(req: NextRequest) {
  if (!req.cookies.get("rd_session")) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|f/|login|offline|install.sh|_next|icons|manifest.webmanifest|sw.js|favicon.ico).*)"],
};
