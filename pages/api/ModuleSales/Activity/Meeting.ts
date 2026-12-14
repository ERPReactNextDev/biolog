import { NextApiRequest, NextApiResponse } from "next";
import { supabase } from "@/lib/supabase";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!supabase) {
    console.error("[Meeting] Supabase client not initialized.");
    return res.status(500).json({ error: "Database connection error" });
  }

  if (req.method === "POST") {
    try {
      const { 
        ReferenceID, 
        Title, 
        StartDate, 
        EndDate, 
        Remarks, 
        TSM,
        Manager,
        CompanyName,
        Location
      } = req.body;

      if (!ReferenceID || !StartDate || !EndDate || !Title) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      const start = new Date(StartDate);
      const end = new Date(EndDate);

      if (isNaN(start.getTime()) || isNaN(end.getTime())) {
        return res.status(400).json({ error: "Invalid StartDate or EndDate format" });
      }

      const newMeeting = {
        referenceid:   ReferenceID,
        tsm:           TSM || "",
        manager:       Manager || "",
        type_activity: Title,
        remarks:       Remarks || "",
        start_date:    start.toISOString(),
        end_date:      end.toISOString(),
        company_name:  CompanyName || "",
        location:      Location || "",
        // date_created has a default value in DB
      };

      const { data, error } = await supabase.from("meetings").insert(newMeeting).select().maybeSingle();
      if (error) throw error;
      
      return res.status(201).json({ 
        message: "Meeting created successfully", 
        id: data?.id,
        _id: data?.id // for compatibility
      });
    } catch (error) {
      console.error("create meeting error:", error);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  }

  if (req.method === "GET") {
    try {
      const { referenceID, startDate, endDate, role, id } = req.query;
      
      let query = supabase.from("meetings").select("*");

      if (id) {
        query = query.eq("id", id as string);
      } else if (role !== "SuperAdmin" && role !== "Human Resources" && referenceID) {
        query = query.eq("referenceid", referenceID);
      }

      if (startDate && endDate) {
        const start = new Date(startDate as string);
        const end = new Date(endDate as string);
        if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
          query = query.gte("start_date", start.toISOString())
                       .lte("start_date", end.toISOString());
        }
      }

      const { data: rawMeetings, error } = await query.order("start_date", { ascending: true });
      if (error) throw error;

      // Map back to expected frontend fields for compatibility
      const meetings = (rawMeetings || []).map((m: any) => ({
        ...m,
        _id:         m.id,
        ReferenceID: m.referenceid,
        TSM:         m.tsm,
        Title:       m.type_activity,
        StartDate:   m.start_date,
        EndDate:     m.end_date,
        Remarks:     m.remarks,
        CreatedAt:   m.date_created,
        Manager:     m.manager,
        CompanyName: m.company_name,
        Location:    m.location ?? m.Location ?? null,
        Latitude:    m.latitude ?? null,
        Longitude:   m.longitude ?? null,
        NavActive:      m.nav_active ?? false,
        NavStartedAt:   m.nav_started_at ?? null,
        NavStoppedAt:   m.nav_stopped_at ?? null,
        NavLastLat:     m.nav_last_lat ?? null,
        NavLastLng:     m.nav_last_lng ?? null,
        NavRemainingM:  m.nav_remaining_m ?? null,
        NavEtaS:        m.nav_eta_s ?? null,
        NavRemarks:     m.nav_remarks ?? null
      }));

      return res.status(200).json(meetings);
    } catch (error) {
      console.error("fetch meetings error:", error);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  }

  if (req.method === "PATCH") {
    try {
      const {
        id,
        nav_active,
        nav_started_at,
        nav_stopped_at,
        nav_last_lat,
        nav_last_lng,
        nav_remaining_m,
        nav_eta_s,
        nav_remarks,
      } = req.body || {};

      if (!id) {
        return res.status(400).json({ error: "Missing meeting id" });
      }

      const patch: Record<string, unknown> = { nav_updated_at: new Date().toISOString() };
      if (typeof nav_active === "boolean") patch.nav_active = nav_active;
      if (nav_started_at !== undefined) patch.nav_started_at = nav_started_at;
      if (nav_stopped_at !== undefined) patch.nav_stopped_at = nav_stopped_at;
      if (nav_last_lat !== undefined) patch.nav_last_lat = nav_last_lat;
      if (nav_last_lng !== undefined) patch.nav_last_lng = nav_last_lng;
      if (nav_remaining_m !== undefined) patch.nav_remaining_m = nav_remaining_m;
      if (nav_eta_s !== undefined) patch.nav_eta_s = nav_eta_s;
      if (nav_remarks !== undefined) patch.nav_remarks = nav_remarks;

      const { error } = await supabase.from("meetings").update(patch).eq("id", id);
      if (error) throw error;

      return res.status(200).json({ message: "Meeting navigation updated" });
    } catch (error) {
      console.error("update meeting nav error:", error);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  }

  return res.status(405).json({ error: "Method Not Allowed" });
}