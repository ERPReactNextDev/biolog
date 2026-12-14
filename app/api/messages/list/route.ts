// app/api/messages/list/route.ts
//
// GET /api/messages/list?user=REF
// → all direct conversations for the user, sorted by last_message_at desc.

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Lazy service-role client — created on first use so missing env vars don't
// crash the build (route modules are evaluated during page-data collection).
let _supabaseAdmin: ReturnType<typeof createClient> | null = null;
const supabaseAdmin = new Proxy({} as ReturnType<typeof createClient>, {
  get(_t, prop) {
    if (!_supabaseAdmin) {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) {
        throw new Error("Supabase env vars (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY) are not configured");
      }
      _supabaseAdmin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    }
    const value = Reflect.get(_supabaseAdmin, prop);
    return typeof value === "function" ? value.bind(_supabaseAdmin) : value;
  },
});

export async function GET(req: Request) {
  const user = new URL(req.url).searchParams.get("user")?.trim();
  if (!user) {
    return NextResponse.json({ error: "Missing user param" }, { status: 400 });
  }

  try {
    const { data: convs, error } = await supabaseAdmin
      .from("conversations")
      .select("id, name, conversation_type, last_message_at")
      .eq("conversation_type", "direct")
      .order("last_message_at", { ascending: false });

    if (error) throw error;

    const userConvs = (convs || []).filter((c: any) => {
      const parts = (c.name || "").split("|");
      return parts.includes(user);
    });

    const conversations = await Promise.all(
      userConvs.map(async (c: any) => {
        const parts = (c.name || "").split("|");
        const otherId = parts.length === 2 ? (parts[0] === user ? parts[1] : parts[0]) : null;

        const { data: msgs } = await supabaseAdmin
          .from("messages")
          .select("id, sender_id, content, created_at")
          .eq("conversation_id", c.id)
          .eq("is_deleted", false)
          .order("created_at", { ascending: false })
          .limit(1);

        const lastMsg = msgs?.[0];

        let otherName = otherId || "Unknown";
        if (otherId) {
          const { data: u } = await supabaseAdmin
            .from("users")
            .select("Firstname, Lastname")
            .eq("ReferenceID", otherId)
            .maybeSingle();
          if (u) {
            otherName = [u.Firstname, u.Lastname].filter(Boolean).join(" ").trim() || otherId;
          }
        }

        return {
          id: c.id,
          other_id: otherId,
          other_name: otherName,
          last_message_at: c.last_message_at,
          last_message: lastMsg?.content || null,
          last_sender_id: lastMsg?.sender_id || null,
          unread: lastMsg?.sender_id !== user,
        };
      })
    );

    return NextResponse.json({ conversations });
  } catch (err: any) {
    console.error("[messages/list GET]", err);
    return NextResponse.json({ error: err?.message ?? "Server error" }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
