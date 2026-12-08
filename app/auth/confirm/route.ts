import { type EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Mail security scanners probe email links with HEAD. Without this export,
// Next.js answers HEAD by running GET, which would consume the single-use
// token_hash and leave the real click with /login?error=invalid-link. HEAD
// must stay side-effect free.
export function HEAD(): Response {
  return new Response(null, { status: 204 });
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const token_hash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const next = url.searchParams.get("next") ?? "/";

  if (token_hash && type) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash });
    if (!error) {
      return NextResponse.redirect(`${url.origin}${next}`);
    }
  }

  return NextResponse.redirect(`${url.origin}/login?error=invalid-link`);
}
