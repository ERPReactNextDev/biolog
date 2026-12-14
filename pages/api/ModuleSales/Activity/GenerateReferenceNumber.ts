import { NextApiRequest, NextApiResponse } from "next";
import { supabase } from "@/lib/supabase";

export default async function generateReferenceNumber(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  try {
    if (!supabase) {
      console.error("[GenerateReferenceNumber] Supabase client not initialized.");
      return res.status(500).json({ error: "Database connection error" });
    }

    // Get the current year
    const currentYear = new Date().getFullYear();

    // Count existing reference numbers for this year
    const { data: existing, error: countError } = await supabase
      .from("client_contacts")
      .select("reference_number")
      .like("reference_number", `${currentYear}-%`);

    if (countError) {
      console.error("Error counting reference numbers:", countError);
      throw countError;
    }

    // Generate next sequential number
    const count = existing?.length || 0;
    const nextNumber = (count + 1).toString().padStart(4, "0");
    const referenceNumber = `${currentYear}-${nextNumber}`;

    return res.status(200).json({
      referenceNumber,
    });

  } catch (error) {
    console.error("[GenerateReferenceNumber] error:", error);
    return res.status(500).json({ error: "Failed to generate reference number" });
  }
}
