import { NextResponse, type NextRequest } from 'next/server';

// Top-level pages that are not company slugs.
const RESERVED = new Set(['login', 'invite', 'profile', 'platform', 'select-tenant']);

/** https://host/<slug> is a company's own address: send it to the dashboard (which shows that company's login when signed out). */
export function middleware(req: NextRequest) {
  const slug = /^\/([a-z0-9][a-z0-9-]{1,61}[a-z0-9])\/?$/.exec(req.nextUrl.pathname)?.[1];
  if (!slug || RESERVED.has(slug)) return NextResponse.next();
  return NextResponse.redirect(new URL(`/${slug}/dashboard`, req.url), 307); // Next sends it as a relative Location
}

export const config = { matcher: '/:slug' };
