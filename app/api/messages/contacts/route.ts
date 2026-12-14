// app/api/messages/contacts/route.ts
//
// GET /api/messages/contacts?user=REF
// → all active users in the Sales, CSR, or Accounting departments
//   (excluding the requester) — used to start a new chat.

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
    const { data, error } = await supabaseAdmin
      .from("users")
      .select("ReferenceID, Firstname, Lastname, profilePicture, Position, Role, Department, Status, Connection")
      .order("Firstname", { ascending: true })
      .limit(5000);

    if (error) throw error;

    const inactive = new Set(["resigned", "terminated", "inactive"]);
    const allowedDepts = new Set(["sales", "csr", "accounting"]);
    const contacts = (data ?? [])
      .filter((u: any) => {
        const dept = (u.Department ?? "").trim().toLowerCase();
        const status = (u.Status ?? "").trim().toLowerCase();
        return (
          allowedDepts.has(dept) &&
          !inactive.has(status) &&
          u.ReferenceID &&
          u.ReferenceID !== user
        );
      })
      .map((u: any) => ({
        ReferenceID: u.ReferenceID,
        Firstname: u.Firstname ?? "",
        Lastname: u.Lastname ?? "",
        profilePicture: u.profilePicture || undefined,
        Position: u.Position || undefined,
        Role: u.Role || undefined,
        Department: u.Department?.trim() || undefined,
        Connection: u.Connection || undefined,
      }));

    return NextResponse.json({ contacts });
  } catch (err: any) {
    console.error("[messages/contacts GET]", err);
    return NextResponse.json({ error: err?.message ?? "Server error" }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
