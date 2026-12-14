import { NextApiRequest, NextApiResponse } from "next";
import { supabase } from "@/lib/supabase";

export default async function saveClientContact(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  try {
    if (!supabase) {
      console.error("[SaveClientContact] Supabase client not initialized.");
      return res.status(500).json({ error: "Database connection error" });
    }

    const { company_name, contact_person, contact_number, email_address, remarks, reference_number, referenceId } = req.body;

    if (!company_name || typeof company_name !== "string" || !company_name.trim()) {
      return res.status(400).json({ error: "company_name is required" });
    }

    if (!referenceId || typeof referenceId !== "string" || !referenceId.trim()) {
      return res.status(400).json({ error: "referenceId is required" });
    }

    // Insert into client_contacts table
    const { data, error } = await supabase
      .from("client_contacts")
      .insert({
        company_name: company_name.trim(),
        contact_person: contact_person?.trim() || null,
        contact_number: contact_number?.trim() || null,
        email_address: email_address?.trim() || null,
        remarks: remarks?.trim() || null,
        reference_number: reference_number?.trim() || null,
        reference_id: referenceId.trim(),
        date_created: new Date().toISOString(),
      })
      .select()
      .single();

    if (error) {
      console.error("Supabase saveClientContact error:", error);
      throw error;
    }

    return res.status(200).json({
      success: true,
      data,
    });

  } catch (error) {
    console.error("[SaveClientContact] error:", error);
    return res.status(500).json({ error: "Failed to save client contact" });
  }
}
