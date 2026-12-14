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

// POST /api/messages - Send a message (text or file)
export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") || "";
    let sender_id: string, receiver_id: string, content: string, file: File | null = null;
    let replyToMessageId: string | null = null;

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      sender_id = formData.get("sender_id") as string;
      receiver_id = formData.get("receiver_id") as string;
      content = (formData.get("content") as string) || "";
      file = formData.get("file") as File | null;
      replyToMessageId = formData.get("reply_to_message_id") as string | null;
    } else {
      const body = await req.json();
      sender_id = body.sender_id;
      receiver_id = body.receiver_id;
      content = body.content;
      if (body.reply_to_message_id) {
        replyToMessageId = body.reply_to_message_id;
      }
    }

    if (!sender_id || !receiver_id) {
      return NextResponse.json(
        { error: "Missing required fields: sender_id, receiver_id" },
        { status: 400 }
      );
    }

    // Staff-to-staff direct chats: name = "REF1|REF2" (sorted), conversation_type = 'direct'
    const pair = [sender_id, receiver_id].sort().join("|");
    const conversationName = pair;

    const { data: conversation } = await supabaseAdmin
      .from("conversations")
      .select("id")
      .eq("conversation_type", "direct")
      .eq("name", conversationName)
      .limit(1)
      .maybeSingle();

    let conversationId: string;

    if (conversation?.id) {
      conversationId = conversation.id;
    } else {
      const { data: newConv } = await supabaseAdmin
        .from("conversations")
        .insert({
          conversation_type: "direct",
          name: conversationName,
          created_by: sender_id,
          last_message_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      conversationId = newConv?.id || "";
    }

    let messageData: any = {
      conversation_id: conversationId,
      sender_id,
      content,
      message_type: file ? "file" : "text",
    };

    if (replyToMessageId) {
      messageData.reply_to_message_id = replyToMessageId;
    }

    if (file) {
      const { data: uploadData, error: uploadError } = await supabaseAdmin.storage
        .from("chat-attachments")
        .upload(`${conversationId}/${Date.now()}-${file.name}`, file);

      if (uploadError) {
        console.error("[POST /api/messages] File upload error:", uploadError);
        return NextResponse.json(
          { error: "Failed to upload file" },
          { status: 500 }
        );
      }

      const fileUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/chat-attachments/${uploadData.path}`;
      messageData.content = "";
      messageData.meta = {
        url: fileUrl,
        name: file.name,
        size: file.size,
        type: file.type,
      };
      if (file.type.startsWith("image/")) {
        messageData.message_type = "image";
      }
    }

    const { data: message } = await supabaseAdmin
      .from("messages")
      .insert(messageData)
      .select()
      .single();

    await supabaseAdmin
      .from("conversations")
      .update({ last_message_at: new Date().toISOString() })
      .eq("id", conversationId);

    return NextResponse.json({ success: true, message }, { status: 201 });
  } catch (error: any) {
    console.error("[POST /api/messages]", error);
    return NextResponse.json(
      { error: error.message || "Failed to send message" },
      { status: 500 }
    );
  }
}

// GET /api/messages?user1=...&user2=... - Fetch conversation messages
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const user1 = searchParams.get("user1");
    const user2 = searchParams.get("user2");

    if (!user1 || !user2) {
      return NextResponse.json(
        { error: "Missing required params: user1, user2" },
        { status: 400 }
      );
    }

    const pair = [user1, user2].sort().join("|");
    const { data: conversation } = await supabaseAdmin
      .from("conversations")
      .select("id")
      .eq("conversation_type", "direct")
      .eq("name", pair)
      .limit(1)
      .maybeSingle();

    if (!conversation) {
      return NextResponse.json({ messages: [] });
    }

    const { data: messages } = await supabaseAdmin
      .from("messages")
      .select("*")
      .eq("conversation_id", conversation.id)
      .eq("is_deleted", false)
      .order("created_at", { ascending: true });

    return NextResponse.json({ messages: messages || [] });
  } catch (error: any) {
    console.error("[GET /api/messages]", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch messages" },
      { status: 500 }
    );
  }
}

export const dynamic = "force-dynamic";
