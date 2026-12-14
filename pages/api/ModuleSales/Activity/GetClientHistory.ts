import { NextApiRequest, NextApiResponse } from "next";
import { supabase } from "@/lib/supabase";
import { neon } from "@neondatabase/serverless";

export default async function getClientHistory(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  try {
    const { accountReferenceNumber } = req.query;

    if (!accountReferenceNumber || typeof accountReferenceNumber !== "string" || !accountReferenceNumber.trim()) {
      return res.status(400).json({ error: "accountReferenceNumber is required" });
    }

    const refNum = accountReferenceNumber.trim();

    if (!supabase) {
      return res.status(503).json({ error: "Supabase not configured" });
    }

    // Fetch from Supabase history table for transactions
    const { data: history, error } = await supabase
      .from("history")
      .select("account_reference_number, company_name, type_activity, date_created, date_updated, tsm_approved_date")
      .eq("account_reference_number", refNum)
      .order("date_updated", { ascending: false, nullsFirst: false })
      .limit(5);

    if (error) {
      console.error("[GetClientHistory] Supabase error:", error);
      return res.status(500).json({ error: "Failed to fetch client history" });
    }

    console.log("[GetClientHistory] fetched history:", history);

    // Fetch status from Neon accounts table
    let accountStatus = null;
    try {
      const DATABASE_URL = process.env.TASKFLOW_DB;
      if (DATABASE_URL) {
        const sql = neon(DATABASE_URL);
        const accounts = await sql`
          SELECT status
          FROM accounts
          WHERE account_reference_number = ${refNum}
          LIMIT 1
        `;
        if (accounts && accounts.length > 0) {
          accountStatus = accounts[0].status;
        }
      }
    } catch (error) {
      console.log("[GetClientHistory] failed to fetch account status from Neon:", error);
    }

    // Merge account status into history data
    const historyWithStatus = (history || []).map((item: any) => ({
      ...item,
      status: accountStatus,
    }));

    return res.status(200).json({
      success: true,
      history: historyWithStatus,
    });

  } catch (error) {
    console.error("[GetClientHistory] error:", error);
    return res.status(500).json({ error: "Failed to fetch client history" });
  }
}
