"use client";

/* ============================================================================
   NAVIGATE — live turn-by-turn-ish view for a scheduled meeting
   ----------------------------------------------------------------------------
   Watches the device GPS, draws the OSRM route to the meeting's dropoff, and
   keeps ETA / distance updated as the agent moves. Destination coordinates
   come from the meetings row when Taskflow saved them; otherwise the stored
   address is forward-geocoded through Nominatim once.
   ========================================================================== */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  Circle,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import {
  Flag,
  LocateFixed,
  LogIn,
  MapPin,
  Navigation,
  Route,
  X,
} from "lucide-react";
import { MintDrawer } from "@/components/mint";
import { Button, Card, Pill, SectionLabel } from "./ui";
import type { Meeting } from "./data";
import { formatPHDate, formatPHTimeStr } from "@/lib/ph-time";

// Fix leaflet's default icon paths (needed when dynamically importing).
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png",
  iconUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png",
  shadowUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
});

const MANILA: [number, number] = [14.5995, 120.9842];
const ARRIVE_M = 60;          // closer than this counts as arrived
const REROUTE_M = 30;         // refetch the route after moving this far
const REROUTE_MS = 30_000;    // …or after this long, whichever comes first

interface Coords { lat: number; lng: number }
interface RouteInfo {
  distanceM: number;
  durationS: number;
  /** GeoJSON order: [lng, lat] pairs. */
  coords: [number, number][];
}

function haversineM(a: Coords, b: Coords): number {
  const R = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function fmtDuration(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 1) return "<1 min";
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

function fmtDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/* OSRM demo server — free, no key. `foot` first (field agents walk), falling
   back to `driving` if the profile isn't available. */
async function fetchRoute(from: Coords, to: Coords): Promise<RouteInfo | null> {
  for (const profile of ["foot", "driving"]) {
    try {
      const res = await fetch(
        `https://router.project-osrm.org/route/v1/${profile}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`
      );
      if (!res.ok) continue;
      const j = await res.json();
      const r = j?.routes?.[0];
      if (!r?.geometry?.coordinates?.length) continue;
      return {
        distanceM: Number(r.distance) || 0,
        durationS: Number(r.duration) || 0,
        coords: r.geometry.coordinates as [number, number][],
      };
    } catch {
      /* try next profile */
    }
  }
  return null;
}

export function NavigateSheet({
  open,
  onClose,
  meeting,
  onAttend,
}: {
  open: boolean;
  onClose: () => void;
  meeting: Meeting | null;
  /** Opens the site-visit drawer (Time In / Time Out) for this meeting's
      client. Only passed when the agent may use the sales drawer. */
  onAttend?: () => void;
}) {
  const mapRef = useRef<any>(null);

  const [dest, setDest] = useState<Coords | null>(null);
  const [destError, setDestError] = useState("");
  const [pos, setPos] = useState<(Coords & { accuracyM: number | null }) | null>(null);
  const [geoError, setGeoError] = useState("");
  const [route, setRoute] = useState<RouteInfo | null>(null);
  const [routing, setRouting] = useState(false);
  const [follow, setFollow] = useState(true);
  /* Tracking is opt-in: nothing watches GPS or calls the router until the
     agent taps Start — opening the sheet just shows the dropoff. */
  const [navActive, setNavActive] = useState(false);
  const [stopPrompt, setStopPrompt] = useState(false);
  const [stopRemarks, setStopRemarks] = useState("");

  const watchId = useRef<number | null>(null);
  const lastRouteFor = useRef<Coords | null>(null);
  const lastRouteAt = useRef(0);
  const centeredRef = useRef(false);
  const lastNavSave = useRef(0);

  /* Fire-and-forget PATCH so tracking state survives a refresh. */
  const persistNav = useCallback(
    (patch: Record<string, unknown>) => {
      const id = meeting?._id;
      if (!id) return;
      fetch("/api/ModuleSales/Activity/Meeting", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      }).catch(() => {});
    },
    [meeting?._id]
  );

  /* MapContainer ref + one-time drag listener: grabbing the map pauses follow
     so the agent can look around; the target button resumes it. */
  const setMapRef = useCallback((m: any) => {
    mapRef.current = m;
    if (m && !m.__navBound) {
      m.__navBound = true;
      m.on("dragstart", () => setFollow(false));
    }
  }, []);

  /* ── Resolve the dropoff: stored coords first, geocode the address after ── */
  useEffect(() => {
    if (!open || !meeting) return;
    let cancelled = false;

    setDest(null);
    setDestError("");
    setPos(null);
    setGeoError("");
    setRoute(null);
    setRouting(false);
    setFollow(true);
    setNavActive(false);
    setStopPrompt(false);
    setStopRemarks("");
    centeredRef.current = false;
    lastRouteFor.current = null;
    lastRouteAt.current = 0;

    const lat = Number(meeting.Latitude);
    const lng = Number(meeting.Longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
      setDest({ lat, lng });
    } else if (meeting.Location?.trim()) {
      fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(
          meeting.Location.trim()
        )}`
      )
        .then((r) => (r.ok ? r.json() : []))
        .then((rows: any[]) => {
          const row = rows?.[0];
          if (cancelled) return;
          if (row && Number.isFinite(Number(row.lat)) && Number.isFinite(Number(row.lon))) {
            setDest({ lat: Number(row.lat), lng: Number(row.lon) });
          } else {
            setDestError("Couldn't find this address on the map.");
          }
        })
        .catch(() => {
          if (!cancelled) setDestError("Couldn't look up this address right now.");
        });
    } else {
      setDestError("This meeting has no location set.");
    }

    /* Resume a tracking session that was still active — the meeting prop is
       stale (fetched before tracking started), so fetch the fresh nav state.
       localStorage covers the tiny window before the PATCH lands. */
    const mid = meeting._id;
    if (mid) {
      const lsKey = `navsession:${mid}`;
      const lsActive =
        typeof window !== "undefined" && localStorage.getItem(lsKey) === "1";
      fetch(`/api/ModuleSales/Activity/Meeting?id=${encodeURIComponent(mid)}`)
        .then((r) => (r.ok ? r.json() : []))
        .then((rows: any[]) => {
          if (cancelled) return;
          const m = Array.isArray(rows) ? rows[0] : rows;
          const active = !!m?.NavActive || lsActive;
          if (active) {
            setNavActive(true);
            const la = Number(m?.NavLastLat ?? meeting.NavLastLat);
            const ln = Number(m?.NavLastLng ?? meeting.NavLastLng);
            if (Number.isFinite(la) && Number.isFinite(ln)) {
              setPos({ lat: la, lng: ln, accuracyM: null });
            }
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, meeting?._id]);

  /* ── Live position — only while tracking is started ── */
  useEffect(() => {
    if (!open || !navActive || !meeting) return;

    if (!navigator.geolocation) {
      setGeoError("This device doesn't support GPS.");
      return;
    }
    setGeoError("");
    const applyFix = (p: GeolocationPosition) =>
      setPos({
        lat: p.coords.latitude,
        lng: p.coords.longitude,
        accuracyM:
          typeof p.coords.accuracy === "number" && Number.isFinite(p.coords.accuracy)
            ? p.coords.accuracy
            : null,
      });
    // One-shot fix so the pin + route appear immediately, then watchPosition
    // keeps it live as the agent moves toward the dropoff.
    navigator.geolocation.getCurrentPosition(applyFix, () => {}, {
      enableHighAccuracy: true,
      maximumAge: 5_000,
      timeout: 15_000,
    });
    watchId.current = navigator.geolocation.watchPosition(
      applyFix,
      (err) => {
        if (err?.code === err?.PERMISSION_DENIED) {
          setGeoError("Location permission denied — allow location to navigate.");
        } else {
          setGeoError("Waiting for a GPS signal…");
        }
      },
      { enableHighAccuracy: true, maximumAge: 3_000, timeout: 20_000 }
    );

    return () => {
      if (watchId.current !== null) {
        navigator.geolocation.clearWatch(watchId.current);
        watchId.current = null;
      }
    };
  }, [open, navActive, meeting?._id]);

  /* ── Re-route when the agent has moved enough (or enough time passed) ── */
  useEffect(() => {
    if (!navActive || !pos || !dest) return;
    const now = Date.now();
    const last = lastRouteFor.current;
    const movedEnough =
      !last || haversineM(last, pos) > REROUTE_M || now - lastRouteAt.current > REROUTE_MS;
    if (!movedEnough) return;

    let cancelled = false;
    setRouting(true);
    fetchRoute(pos, dest)
      .then((r) => {
        if (cancelled) return;
        setRoute(r);
        lastRouteFor.current = { lat: pos.lat, lng: pos.lng };
        lastRouteAt.current = Date.now();
      })
      .finally(() => {
        if (!cancelled) setRouting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pos, dest, navActive]);

  /* ── Follow the agent until they grab the map ── */
  useEffect(() => {
    const map: any = mapRef.current;
    if (!map || !pos) return;
    if (!follow) return;
    if (!centeredRef.current) {
      centeredRef.current = true;
      map.flyTo([pos.lat, pos.lng], 16, { duration: 0.6 });
      return;
    }
    map.panTo([pos.lat, pos.lng]);
  }, [pos, follow]);

  const straightM = useMemo(
    () => (pos && dest ? haversineM(pos, dest) : null),
    [pos, dest]
  );
  const remainingM = route?.distanceM ?? straightM;
  const arrived = remainingM != null && remainingM <= ARRIVE_M;

  // Walking ETA fallback (~4.5 km/h) when OSRM has no answer (offline etc.)
  const etaLabel = useMemo(() => {
    if (!navActive) return "Ready";
    if (arrived) return "Arrived";
    if (route) return fmtDuration(route.durationS);
    if (remainingM != null) return `~${fmtDuration((remainingM / 1000 / 4.5) * 3600)} walk`;
    return "—";
  }, [navActive, arrived, route, remainingM]);

  /* ── Persist live progress (throttled) so a refresh loses nothing ── */
  useEffect(() => {
    if (!open || !navActive || !pos || !dest) return;
    const now = Date.now();
    if (now - lastNavSave.current < 10_000) return;
    lastNavSave.current = now;
    persistNav({
      nav_last_lat: pos.lat,
      nav_last_lng: pos.lng,
      nav_remaining_m: route?.distanceM ?? haversineM(pos, dest),
      nav_eta_s: route?.durationS ?? null,
    });
  }, [open, navActive, pos, dest, route, persistNav]);

  if (!meeting) return null;

  const googleDir = dest
    ? `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`
    : meeting.Location
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(meeting.Location)}`
      : null;

  return (
    <MintDrawer
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      onClose={onClose}
      title="Navigate"
      header={
        <>
          <div
            className="px-5 pb-5 flex-shrink-0"
            style={{ background: "var(--info-soft)" }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-1.5">
                  <Pill tone="info" dot>
                    {meeting.Title || "Meeting"}
                  </Pill>
                </div>
                <h2 className="text-[19px] font-black text-[var(--text)] leading-tight truncate">
                  {meeting.CompanyName || meeting.Title || "Meeting"}
                </h2>
                <p className="text-[11.5px] font-semibold text-[var(--text-muted)] mt-1 flex items-center gap-1.5">
                  <MapPin size={12} className="shrink-0" />
                  <span className="truncate">{meeting.Location || "No location set"}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
                style={{ background: "var(--card)", color: "var(--text-muted)" }}
              >
                <X size={18} />
              </button>
            </div>
          </div>
        </>
      }
    >
      <div className="flex flex-col gap-3 px-5 py-4" style={{ background: "var(--card)" }}>
        {/* ETA strip */}
        <Card className="p-3.5 flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-[13px] flex items-center justify-center shrink-0"
            style={{
              background: arrived ? "var(--mint-soft)" : "var(--info-soft)",
              color: arrived ? "var(--mint-strong)" : "var(--info)",
            }}
          >
            {arrived ? <Flag size={19} /> : <Navigation size={19} />}
          </div>
          <div className="flex-1 min-w-0">
            <SectionLabel>{arrived ? "You've arrived" : "Time remaining"}</SectionLabel>
            <p className="mint-num text-[20px] font-black text-[var(--text)] leading-tight mt-0.5">
              {etaLabel}
            </p>
            <p className="text-[11px] font-semibold text-[var(--text-muted)] mt-0.5">
              {remainingM != null && navActive
                ? `${fmtDistance(remainingM)} away${route ? " · route" : " · straight line"}`
                : navActive
                  ? "Calculating…"
                  : "Tap Start to begin tracking"}
              {routing && " · updating…"}
            </p>
          </div>
          {meeting.StartDate && (
            <div className="text-right shrink-0">
              <SectionLabel>Schedule</SectionLabel>
              <p className="text-[11px] font-bold text-[var(--text)] mt-0.5">
                {formatPHTimeStr(meeting.StartDate)}
              </p>
              <p className="text-[10px] font-semibold text-[var(--text-faint)]">
                {formatPHDate(new Date(meeting.StartDate), { month: "short", day: "numeric" })}
              </p>
            </div>
          )}
        </Card>

        {(destError || geoError) && (
          <p className="text-[11.5px] font-bold text-[var(--clay-ink)]">
            {destError || geoError}
          </p>
        )}

        {/* Map */}
        <div
          className="relative rounded-[var(--r-card)] overflow-hidden border border-[var(--border)]"
          style={{ height: "46vh", minHeight: 300 }}
        >
          <MapContainer
            ref={setMapRef}
            center={pos ? [pos.lat, pos.lng] : dest ? [dest.lat, dest.lng] : MANILA}
            zoom={pos ? 16 : dest ? 14 : 12}
            style={{ width: "100%", height: "100%" }}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {dest && (
              <>
                <Marker position={[dest.lat, dest.lng]}>
                  <Popup>{meeting.CompanyName || meeting.Title || "Meeting"}</Popup>
                </Marker>
                <Circle
                  center={[dest.lat, dest.lng]}
                  radius={ARRIVE_M}
                  pathOptions={{ color: "var(--mint)", weight: 1.5, dashArray: "6 6", fillOpacity: 0.08 }}
                />
              </>
            )}
            {route && (
              <Polyline
                positions={route.coords.map(([lng, lat]) => [lat, lng] as [number, number])}
                pathOptions={{ color: "#2563eb", weight: 5, opacity: 0.75 }}
              />
            )}
            {pos && (
              <>
                <Circle
                  center={[pos.lat, pos.lng]}
                  radius={pos.accuracyM ?? 25}
                  pathOptions={{ color: "#2563eb", weight: 1, fillOpacity: 0.12 }}
                />
                <Marker position={[pos.lat, pos.lng]}>
                  <Popup>You are here</Popup>
                </Marker>
              </>
            )}
          </MapContainer>
          {/* Recenter / follow toggle */}
          <button
            type="button"
            onClick={() => {
              setFollow(true);
              if (pos && mapRef.current) mapRef.current.panTo([pos.lat, pos.lng]);
            }}
            aria-label="Recenter on me"
            className="absolute right-3 bottom-3 w-10 h-10 rounded-full flex items-center justify-center shadow-md"
            style={{ background: "var(--card)", color: follow ? "var(--mint-strong)" : "var(--text-muted)", border: "1px solid var(--border)" }}
          >
            <LocateFixed size={17} />
          </button>
        </div>
        <p className="text-[10.5px] font-semibold text-[var(--text-faint)] flex items-center gap-1.5">
          <Route size={12} className="shrink-0" />
          {route
            ? "Route via OpenStreetMap — follows roads."
            : "Straight-line estimate until the route loads."}
          {" "}Drag the map to look around — tap the target to follow again.
        </p>

        {/* Start / stop tracking — GPS and routing stay off until tapped */}
        {!navActive ? (
          <Button
            full
            size="lg"
            icon={<Navigation size={18} />}
            disabled={!dest}
            onClick={() => {
              setNavActive(true);
              if (meeting._id) {
                try {
                  localStorage.setItem(`navsession:${meeting._id}`, "1");
                } catch {}
                window.dispatchEvent(new Event("navsession-change"));
              }
              persistNav({
                nav_active: true,
                nav_started_at: new Date().toISOString(),
                nav_stopped_at: null,
              });
            }}
          >
            {dest ? "Start Navigation" : "Finding destination…"}
          </Button>
        ) : stopPrompt ? (
          <Card className="p-3.5 flex flex-col gap-2.5">
            <div>
              <SectionLabel>Stop tracking</SectionLabel>
              <p className="text-[12px] font-bold text-[var(--text)] mt-0.5">
                Remarks <span className="text-[var(--clay-ink)]">*</span>
              </p>
              <p className="text-[10.5px] font-semibold text-[var(--text-faint)] mt-0.5">
                Required — e.g. "Arrived at client site", "Meeting ended", "Trip cancelled".
              </p>
            </div>
            <textarea
              value={stopRemarks}
              onChange={(e) => setStopRemarks(e.target.value)}
              rows={3}
              autoFocus
              placeholder="Why are you stopping?"
              className="w-full px-3.5 py-2.5 rounded-[var(--r-btn)] border border-[var(--border-strong)] bg-[var(--card)] text-[13px] font-semibold text-[var(--text)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--mint)] transition-colors resize-none"
            />
            <div className="flex gap-2">
              <Button
                full
                size="md"
                variant="secondary"
                onClick={() => {
                  setStopPrompt(false);
                  setStopRemarks("");
                }}
              >
                Cancel
              </Button>
              <Button
                full
                size="md"
                icon={<Flag size={16} />}
                disabled={!stopRemarks.trim()}
                onClick={() => {
                  if (meeting._id) {
                    try {
                      localStorage.removeItem(`navsession:${meeting._id}`);
                    } catch {}
                    window.dispatchEvent(new Event("navsession-change"));
                  }
                  persistNav({
                    nav_active: false,
                    nav_stopped_at: new Date().toISOString(),
                    nav_remarks: stopRemarks.trim(),
                    nav_last_lat: pos?.lat ?? null,
                    nav_last_lng: pos?.lng ?? null,
                    nav_remaining_m: remainingM,
                    nav_eta_s: route?.durationS ?? null,
                  });
                  setNavActive(false);
                  setStopPrompt(false);
                  setStopRemarks("");
                  setPos(null);
                  setRoute(null);
                  lastRouteFor.current = null;
                  lastRouteAt.current = 0;
                }}
              >
                Confirm stop
              </Button>
            </div>
          </Card>
        ) : (
          <div className="flex items-center gap-2">
            <Button
              full
              size="md"
              variant="secondary"
              icon={<Flag size={16} />}
              onClick={() => setStopPrompt(true)}
            >
              Stop tracking
            </Button>
          </div>
        )}

        {onAttend && (
          <Button
            full
            size="lg"
            icon={<LogIn size={18} />}
            onClick={onAttend}
          >
            {arrived ? "I'm here — log visit" : "Already at the client? Log visit"}
          </Button>
        )}

        {googleDir && (
          <Button
            full
            size="lg"
            variant="secondary"
            icon={<Navigation size={18} />}
            onClick={() => window.open(googleDir, "_blank", "noopener,noreferrer")}
          >
            Open in Google Maps
          </Button>
        )}
      </div>
    </MintDrawer>
  );
}
