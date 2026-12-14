// app/api/messages/delete/route.ts
//
// POST /api/messages/delete
//   body: { message_id, user_id, scope: "me" | "everyone" }

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { message_id, user_id, scope } = body ?? {};
  if (!message_id || !user_id || !["me", "everyone"].includes(scope)) {
    return NextResponse.json({ error: "Missing or invalid params" }, { status: 400 });
  }

  try {
    if (scope === "me") {
      const { error } = await supabaseAdmin
        .from("message_hidden")
        .upsert(
          { message_id, user_id },
          { onConflict: "message_id,user_id", ignoreDuplicates: true }
        );
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }

    const { data: msg, error: fetchErr } = await supabaseAdmin
      .from("messages")
      .select("id, sender_id")
      .eq("id", message_id)
      .single();
    if (fetchErr) throw fetchErr;
    if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    if (msg.sender_id !== user_id) {
      return NextResponse.json({ error: "Only the sender can delete for everyone" }, { status: 403 });
    }

    const { error } = await supabaseAdmin
      .from("messages")
      .update({ is_deleted: true, deleted_at: new Date().toISOString() })
      .eq("id", message_id);
    if (error) throw error;

    await supabaseAdmin.from("message_reactions").delete().eq("message_id", message_id);

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error("[messages/delete POST]", err);
    return NextResponse.json({ error: err?.message ?? "Server error" }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
