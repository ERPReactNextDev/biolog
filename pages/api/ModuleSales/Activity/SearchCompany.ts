import { NextApiRequest, NextApiResponse } from "next";
import { neon } from "@neondatabase/serverless";
import { supabase } from "@/lib/supabase";

export default async function searchCompany(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  try {
    const DATABASE_URL = process.env.TASKFLOW_DB;
    if (!DATABASE_URL) {
      return res.status(503).json({ error: "Database not configured" });
    }

    const { companyName } = req.query;

    if (!companyName || typeof companyName !== "string" || !companyName.trim()) {
      return res.status(400).json({ error: "companyName is required" });
    }

    const search = companyName.trim();

    const sql = neon(DATABASE_URL);

    // Search in the accounts table for matching company names
    const clients = await sql`
      SELECT company_name, tsm, referenceid, manager, account_reference_number, status
      FROM accounts
      WHERE company_name ILIKE ${`%${search}%`}
      LIMIT 10
    `;

    console.log("[SearchCompany] search:", search, "found clients:", clients?.length);

    if (clients && clients.length > 0) {
      // Collect all reference IDs (agent's referenceid) to fetch user names
      const referenceIDs = [...new Set(clients.map((c: any) => c.referenceid).filter(Boolean))];

      // Fetch user names from users table
      let userMap: { [key: string]: string } = {};
      if (referenceIDs.length > 0 && supabase) {
        const { data: users } = await supabase
          .from("users")
          .select("ReferenceID, Firstname, Lastname")
          .in("ReferenceID", referenceIDs);

        if (users) {
          userMap = users.reduce((acc: any, user: any) => {
            acc[user.ReferenceID] = `${user.Firstname} ${user.Lastname}`;
            return acc;
          }, {});
        }
      }

      return res.status(200).json({
        found: true,
        clients: clients.map((c: any) => ({
          company_name: c.company_name,
          tsm: c.tsm,
          agent_name: userMap[c.referenceid] || c.referenceid,
          reference_id: c.referenceid,
          manager: c.manager,
          account_reference_number: c.account_reference_number,
          status: c.status,
        })),
      });
    }

    return res.status(200).json({
      found: false,
      clients: [],
    });

  } catch (error) {
    console.error("[SearchCompany] error:", error);
    return res.status(500).json({ error: "Failed to search company" });
  }
}
