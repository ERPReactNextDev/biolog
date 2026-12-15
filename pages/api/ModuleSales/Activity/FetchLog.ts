import { NextApiRequest, NextApiResponse } from "next";
import { supabase } from "@/lib/supabase";

interface ActivityLog {
  id: string;
  ReferenceID: string;
  Email: string;
  Type: string;
  Status: string;
  Location: string;
  Latitude: string;
  Longitude: string;
  date_created: string;
  PhotoURL?: string;
  Remarks: string;
  SiteVisitAccount?: string;
  account_reference_number?: string;
}

interface MonthlySummary {
  month: string; // Format: "YYYY-MM"
  year: number;
  month_num: number;
  total_logs: number;
  logins: number;
  logouts: number;
  visits: number;
  first_date: string;
  last_date: string;
}

export default async function fetchLogs(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  try {
    if (!supabase) {
      console.error("[FetchLog] Supabase client not initialized.");
      return res.status(500).json({ error: "Database connection error" });
    }

    // ── Pagination ────────────────────────────────────────────────────────────
    const page  = Math.max(1, parseInt((req.query.page  as string) || "1",  10));
    const limit = Math.min(100, Math.max(1, parseInt((req.query.limit as string) || "100", 10)));
    const skip  = (page - 1) * limit;

    // ── Summary mode ─────────────────────────────────────────────────────────
    const summaryMode = req.query.summary === "true";

    // ── Role-based filter ─────────────────────────────────────────────────────
    const role            = typeof req.query.role        === "string" ? req.query.role        : "";
    const userReferenceID = typeof req.query.referenceID === "string" ? req.query.referenceID : "";

    let supabaseQuery = supabase
      .from("tasklog")
      .select("*", { count: "exact" });

    const isAdmin = role === "SuperAdmin" || role === "Human Resources";
    if (!isAdmin) {
      if (!userReferenceID) {
        return res.status(400).json({ error: "referenceID is required for non-admin roles" });
      }
      supabaseQuery = supabaseQuery.eq("ReferenceID", userReferenceID);
    }

    // ── Date filter ───────────────────────────────────────────────────────────
    const startDate = req.query.startDate as string | undefined;
    const endDate   = req.query.endDate   as string | undefined;

    if (startDate) {
      const parsed = new Date(startDate);
      if (isNaN(parsed.getTime())) {
        return res.status(400).json({ error: "Invalid startDate format" });
      }
      supabaseQuery = supabaseQuery.gte("date_created", parsed.toISOString());
    }

    if (endDate) {
      const parsed = new Date(endDate);
      if (isNaN(parsed.getTime())) {
        return res.status(400).json({ error: "Invalid endDate format" });
      }
      supabaseQuery = supabaseQuery.lte("date_created", parsed.toISOString());
    }

    // ── Summary mode: aggregate by month instead of raw rows ─────────────────
    if (summaryMode) {
      // Use raw SQL for aggregation since Supabase JS client doesn't support GROUP BY well
      const { data: summaryData, error: summaryError } = await supabase.rpc(
        "get_monthly_activity_summary",
        {
          p_reference_id: isAdmin ? null : userReferenceID,
          p_start_date: startDate || null,
          p_end_date: endDate || null,
          p_limit: limit,
          p_offset: skip,
        }
      );

      if (summaryError) {
        console.error("[FetchLog] Summary error:", summaryError);
        // Fallback to regular query if RPC doesn't exist
        try {
          const fallbackQuery = `
            SELECT
              TO_CHAR(date_created, 'YYYY-MM') as month,
              EXTRACT(YEAR FROM date_created)::int as year,
              EXTRACT(MONTH FROM date_created)::int as month_num,
              COUNT(*) as total_logs,
              COUNT(*) FILTER (WHERE Status = 'Login') as logins,
              COUNT(*) FILTER (WHERE Status = 'Logout') as logouts,
              COUNT(*) FILTER (WHERE Type = 'Client Visit') as visits,
              MIN(date_created) as first_date,
              MAX(date_created) as last_date
            FROM tasklog
            WHERE 1=1
              ${!isAdmin ? `AND "ReferenceID" = '${userReferenceID}'` : ""}
              ${startDate ? `AND date_created >= '${startDate}'` : ""}
              ${endDate ? `AND date_created <= '${endDate}'` : ""}
            GROUP BY TO_CHAR(date_created, 'YYYY-MM'), EXTRACT(YEAR FROM date_created), EXTRACT(MONTH FROM date_created)
            ORDER BY year DESC, month_num DESC
            LIMIT ${limit} OFFSET ${skip}
          `;
          const { data: fallbackData, error: fallbackError } = await supabase.rpc("exec_sql", { sql: fallbackQuery });
          if (fallbackError) throw fallbackError;
          return res.status(200).json({
            data: fallbackData,
            summary: true,
            pagination: { page, limit, total: fallbackData?.length || 0, totalPages: 1 },
          });
        } catch {
          // Last resort: return empty summary
          return res.status(200).json({
            data: [],
            summary: true,
            pagination: { page, limit, total: 0, totalPages: 0 },
          });
        }
      }

      return res.status(200).json({
        data: summaryData,
        summary: true,
        pagination: {
          page,
          limit,
          total: summaryData?.length || 0,
          totalPages: 1,
        },
      });
    }

    // ── DB (full rows) ────────────────────────────────────────────────────────────
    const { data: rawLogs, count, error } = await supabaseQuery
      .order("date_created", { ascending: false })
      .range(skip, skip + limit - 1);

    if (error) {
      console.error("Supabase fetch error:", error);
      return res.status(503).json({ error: "Failed to fetch logs from database." });
    }

    const logs: ActivityLog[] = (rawLogs || []).map((doc: any) => ({
      id:               doc.id?.toString() || "",
      _id:              doc.id?.toString() || "", // for compatibility
      ReferenceID:      doc.ReferenceID      ?? "",
      Email:            doc.Email            ?? "",
      Type:             doc.Type             ?? "",
      Status:           doc.Status           ?? "",
      Location:         doc.Location         ?? "",
      Latitude:         doc.Latitude         ?? "0",
      Longitude:        doc.Longitude        ?? "0",
      date_created:     doc.date_created,
      PhotoURL:         doc.PhotoURL,
      Remarks:          doc.Remarks          ?? "",
      SiteVisitAccount: doc.SiteVisitAccount,
      account_reference_number: doc.account_reference_number,
    }));

    return res.status(200).json({
      data: logs,
      summary: false,
      pagination: {
        page,
        limit,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / limit),
      },
    });
  } catch (error) {
    console.error("[FetchLog] Unhandled error:", error);
    return res.status(500).json({ error: "Failed to fetch logs" });
  }
}