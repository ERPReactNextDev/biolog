/* ============================================================================
   PHILIPPINE HOLIDAYS
   2026 — Proclamation No. 1006
   2027 — Proclamation No. 1427
   Eid'l Fitr / Eid'l Adha dates are proclaimed separately once confirmed —
   add them here when Malacañang announces the official dates.
   ========================================================================== */

export interface PHHoliday {
  name: string;
  type: "regular" | "special";
}

/** Keyed by "YYYY-MM-DD" (local date, same format as toDateKey). */
export const PH_HOLIDAYS_2026: Record<string, PHHoliday> = {
  // ── Regular holidays ──
  "2026-01-01": { name: "New Year's Day", type: "regular" },
  "2026-04-02": { name: "Maundy Thursday", type: "regular" },
  "2026-04-03": { name: "Good Friday", type: "regular" },
  "2026-04-09": { name: "Araw ng Kagitingan", type: "regular" },
  "2026-05-01": { name: "Labor Day", type: "regular" },
  "2026-06-12": { name: "Independence Day", type: "regular" },
  "2026-08-31": { name: "National Heroes Day", type: "regular" },
  "2026-11-30": { name: "Bonifacio Day", type: "regular" },
  "2026-12-25": { name: "Christmas Day", type: "regular" },
  "2026-12-30": { name: "Rizal Day", type: "regular" },

  // ── Special (non-working) days ──
  "2026-02-17": { name: "Chinese New Year", type: "special" },
  "2026-04-04": { name: "Black Saturday", type: "special" },
  "2026-08-21": { name: "Ninoy Aquino Day", type: "special" },
  "2026-11-01": { name: "All Saints' Day", type: "special" },
  "2026-11-02": { name: "All Souls' Day", type: "special" },
  "2026-12-08": { name: "Feast of the Immaculate Conception", type: "special" },
  "2026-12-24": { name: "Christmas Eve", type: "special" },
  "2026-12-31": { name: "Last Day of the Year", type: "special" },
};

export const PH_HOLIDAYS_2027: Record<string, PHHoliday> = {
  // ── Regular holidays ──
  "2027-01-01": { name: "New Year's Day", type: "regular" },
  "2027-03-25": { name: "Maundy Thursday", type: "regular" },
  "2027-03-26": { name: "Good Friday", type: "regular" },
  "2027-04-09": { name: "Araw ng Kagitingan", type: "regular" },
  "2027-05-01": { name: "Labor Day", type: "regular" },
  "2027-06-12": { name: "Independence Day", type: "regular" },
  "2027-08-30": { name: "National Heroes Day", type: "regular" },
  "2027-11-30": { name: "Bonifacio Day", type: "regular" },
  "2027-12-25": { name: "Christmas Day", type: "regular" },
  "2027-12-30": { name: "Rizal Day", type: "regular" },

  // ── Special (non-working) days ──
  "2027-02-06": { name: "Chinese New Year", type: "special" },
  "2027-03-27": { name: "Black Saturday", type: "special" },
  "2027-08-21": { name: "Ninoy Aquino Day", type: "special" },
  "2027-11-01": { name: "All Saints' Day", type: "special" },
  "2027-11-02": { name: "All Souls' Day", type: "special" },
  "2027-12-08": { name: "Feast of the Immaculate Conception", type: "special" },
  "2027-12-24": { name: "Christmas Eve", type: "special" },
  "2027-12-31": { name: "Last Day of the Year", type: "special" },
};

const ALL_HOLIDAYS: Record<string, PHHoliday> = {
  ...PH_HOLIDAYS_2026,
  ...PH_HOLIDAYS_2027,
};

export function phHolidayFor(dateKey: string): PHHoliday | undefined {
  return ALL_HOLIDAYS[dateKey];
}
