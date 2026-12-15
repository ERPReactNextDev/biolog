"use client";

/* ============================================================================
   BIOLOG · Activity Planner — "Calm Mint"
   ----------------------------------------------------------------------------
   This file is the composition root only. Screens live in ./mint/*, business
   logic lives in ./mint/data.ts, and the design system in ./mint/ui.tsx.
   ========================================================================== */

import React, { useState } from "react";
import dynamic from "next/dynamic";
import { VisuallyHidden } from "@radix-ui/react-visually-hidden";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { X } from "lucide-react";
import { toast } from "sonner";
import ProtectedPageWrapper from "@/components/protected-page-wrapper";
import { UserProvider } from "@/contexts/UserContext";
import { FormatProvider } from "@/contexts/FormatContext";

import {
  useActivityData,
  isSales,
  isAdminish,
  useSystemSettings,
  nextVisitAction,
  type Meeting,
} from "./mint/data";
import { HomeScreen } from "./mint/home";
import { MessagesScreen } from "./mint/messages";
import { CalendarScreen } from "./mint/calendar";
import { ReportsScreen } from "./mint/reports";
import { ProfileScreen } from "./mint/profile";
import type { SiteVisitPayload } from "./mint/site-visit-sheet";
import { ClockDrawer } from "./mint/clock-drawer";
import { BottomNav, LocationFab } from "./mint/shell";
import { MeetingDetailsSheet, CreateMeetingSheet } from "./mint/meetings";
import {
  ErrorOverlay,
  LoadingSkeleton,
  SplashScreen,
  SyncBanner,
  OfflineQueueSheet,
  ExportConfirmSheet,
  TimesheetDetail,
} from "./mint/states";
import { Card, EmptyState, Row, RowGroup, SectionLabel } from "./mint/ui";

const ActivityDialog = dynamic(() => import("@/components/dashboard-dialog"), { ssr: false });
const CreateAttendance = dynamic(() => import("@/components/CreateAttendance"), { ssr: false });
const CreateSalesAttendance = dynamic(
  () => import("@/components/CreateSalesAttenance"),
  { ssr: false }
);
const CameraLazy = dynamic(() => import("@/components/camera"), { ssr: false });
const NavigateSheet = dynamic(
  () => import("./mint/navigate-sheet").then((m) => m.NavigateSheet),
  { ssr: false }
);
const SiteVisitSheet = dynamic(
  () => import("./mint/site-visit-sheet").then((m) => m.SiteVisitSheet),
  { ssr: false }
);

function ActivityPlanner() {
  const data = useActivityData();
  const [siteVisitOpen, setSiteVisitOpen] = useState(false);
  const [clockDrawerOpen, setClockDrawerOpen] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [salesVisitOpen, setSalesVisitOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [viewTimesheet, setViewTimesheet] = useState(false);
  const [createMeetingOpen, setCreateMeetingOpen] = useState(false);
  const [booted, setBooted] = useState(false);
  /* Meeting being attended — its client pre-fills the sales visit drawer. */
  const [attendMeeting, setAttendMeeting] = useState<Meeting | null>(null);
  /* Meeting being navigated to — drives the live map sheet. */
  const [navigateMeeting, setNavigateMeeting] = useState<Meeting | null>(null);

  /* The heavy dialogs below are code-split, but next/dynamic still fetches a
     chunk the moment it is RENDERED — and they all render unconditionally, so
     the attendance forms, dashboard dialog, navigate map and face-api camera
     were downloading on first paint even though every one starts closed.
     Latch them instead: nothing loads until first opened, and once opened it
     stays mounted so close animations and inner state survive. */
  const [lazyReady, setLazyReady] = React.useState({
    attendance: false,
    sales: false,
    dialog: false,
    navigate: false,
    siteVisit: false,
  });

  React.useEffect(() => {
    setLazyReady((p) => ({
      attendance: p.attendance || attendanceOpen,
      sales: p.sales || salesVisitOpen,
      dialog: p.dialog || data.dialogOpen,
      navigate: p.navigate || !!navigateMeeting,
      siteVisit: p.siteVisit || siteVisitOpen,
    }));
  }, [attendanceOpen, salesVisitOpen, data.dialogOpen, navigateMeeting, siteVisitOpen]);

  /* Once the first paint is done, warm the lazy chunks in the background so
     the first tap on Clock In / a meeting doesn't pay the fetch cost. This
     deliberately waits for the critical data fetches (/api/user + first logs
     page) to settle — on a slow mobile connection these multi-hundred-KB
     chunks would otherwise compete with the data the screen needs. */
  const warmedRef = React.useRef(false);
  React.useEffect(() => {
    if (warmedRef.current || !booted || !data.userDetails || data.loading) return;
    warmedRef.current = true;
    const t = setTimeout(() => {
      void import("@/components/CreateAttendance");
      void import("@/components/CreateSalesAttenance");
      void import("@/components/dashboard-dialog");
      void import("./mint/navigate-sheet");
      void import("@/components/camera");
    }, 2000);
    return () => clearTimeout(t);
  }, [booted, data.userDetails, data.loading]);

  // Form state for the existing attendance dialogs (kept so their internal
  // photo / GPS / face flows continue to work unchanged).
  const emptyForm = React.useMemo(
    () => ({
      ReferenceID: data.userDetails?.ReferenceID ?? "",
      Email: data.userDetails?.Email ?? "",
      TSM: data.userDetails?.TSM ?? "",
      manager: data.userDetails?.Manager ?? "",
      Type: "",
      Status: "",
      PhotoURL: "",
      Remarks: "",
    }),
    [data.userDetails]
  );
  // Widened shape so the optional sales-only fields (company_name,
  // contact_person, …) survive the round trip through CreateSalesAttendance.
  type SalesForm = typeof emptyForm & Record<string, any>;
  const [salesForm, setSalesForm] = useState<SalesForm>(emptyForm);
  /* CreateAttendance (standard clock in/out) needs its own live form state —
     it was wired to a static emptyForm + no-op handlers, so tapping Clock In /
     Clock Out never changed Status and the submit could never enable. */
  const [attendanceForm, setAttendanceForm] = useState<any>(emptyForm);

  // Re-seed identity fields whenever the profile resolves
  React.useEffect(() => {
    setSalesForm((prev: any) => ({ ...prev, ...emptyForm }));
    setAttendanceForm((prev: any) => ({ ...prev, ...emptyForm }));
  }, [emptyForm]);

  const onSalesFormChange = (field: string, value: any) =>
    setSalesForm((prev) => ({ ...prev, [field]: value }));
  const onAttendanceFormChange = (field: string, value: any) =>
    setAttendanceForm((prev: any) => ({ ...prev, [field]: value }));

  // Brief splash so the gradient header doesn't flash — kept short because
  // the session gate already showed its own splash on the way in.
  React.useEffect(() => {
    const t = setTimeout(() => setBooted(true), 300);
    return () => clearTimeout(t);
  }, []);

  const sales = isSales(data.userDetails);

  /* Attendance drawer config from the server — the authority on what this agent
     may open. Admin -> Users decides it; the role is only the fallback.

     Kept NULL until the server answers rather than seeded from the role, because
     useState captures its initial value on the FIRST render — when
     data.userDetails is still null and `isSales` is therefore false. Seeding
     there froze "basic" for the whole session, so a TSA was sent to
     CreateAttendance even with an explicit sales permission. Deriving the
     fallback per render below re-evaluates once the profile lands. */
  const [drawerCfg, setDrawerCfg] = React.useState<{
    drawer: "sales" | "basic";
    canLookupClients: boolean;
  } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    /* Deferred — this only decides which attendance drawer opens, and it is
       not needed for first paint. Firing it on mount just adds one more
       request competing with the profile/log fetches on slow connections. */
    const t = setTimeout(() => {
      (async () => {
        try {
          const res = await fetch("/api/attendance/drawer", {
            credentials: "include",
            cache: "no-store",
          });
          if (!res.ok || cancelled) return;
          const j = await res.json();
          if (cancelled || !j?.drawer) return;
          setDrawerCfg({
            drawer: j.drawer === "sales" ? "sales" : "basic",
            canLookupClients: j.canLookupClients !== false,
          });
        } catch {
          /* Fall back to the role. drawerCfg stays null, so the per-render
             fallback below keeps using the live role rather than a frozen seed. */
        }
      })();
    }, 2500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, []);
  const showFab = data.activeTab === "home" || data.activeTab === "calendar";
  const shift = useSystemSettings();

  /* How many group visits this agent could join right now.
     The server applies the team restriction, so a restricted visit is never in
     the response and cannot inflate the badge. Fetched only while Home is
     visible, and failures are silent — a missing badge must never break Home. */
  const [gvJoinable, setGvJoinable] = React.useState(0);

  React.useEffect(() => {
    if (data.activeTab !== "home") return;
    let cancelled = false;
    /* Cosmetic badge — deferred so it doesn't compete with first-paint data. */
    const t = setTimeout(() => {
      (async () => {
        try {
          const res = await fetch("/api/group-visits?scope=feed", {
            credentials: "include",
            cache: "no-store",
          });
          if (!res.ok || cancelled) return;
          const json = await res.json();
          const n = (json.visits || []).filter(
            (v: any) => v.canJoin && v.Status !== "Completed" && v.Status !== "Cancelled"
          ).length;
          if (!cancelled) setGvJoinable(n);
        } catch {
          /* decorative — ignore */
        }
      })();
    }, 2500);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [data.activeTab]);

  // Clock In / Clock Out uses the dedicated drawer — not the components/
  // CreateAttendance dialog. It reuses the same route + offline queue.
  const openPrimary = () => setClockDrawerOpen(true);

  /* THE SERVER DECIDES, NOT THE ROLE.
     These three all used to branch on `isSales(userDetails)`, which is a pure
     role check — so setting "Standard attendance" in Admin -> Users had no
     effect and a TSA kept getting the sales drawer. `drawerCfg.drawer` comes
     from /api/attendance/drawer, which applies the admin's explicit
     can_create_sales_attendance override and only falls back to the role when
     it is unset. Until that resolves, drawerCfg is seeded with the role default
     so there is no flash of the wrong drawer. */
  const salesDrawer = (drawerCfg?.drawer ?? (sales ? "sales" : "basic")) === "sales";

  // The centre FAB keeps its old meaning for Sales (their main task is a site
  // visit); everyone else gets the clock drawer.
  const openFab = () => {
    if (salesDrawer) setSalesVisitOpen(true);
    else setClockDrawerOpen(true);
  };

  /* A sales agent is only allowed the sales drawer when the server said so.
     Rendering CreateSalesAttainment unconditionally left it mounted (and its
     fields in the DOM) for standard-attendance users; keep it mounted so the
     drawer animation/focus state survives, but never open it for them. */
  const salesDrawerVisible = salesDrawer && salesVisitOpen;

  /* Meetings with a live navigation session — drives the tracking animation
     on Today's Activity rows and locks the centre FAB so a second visit can't
     be opened mid-trip. Sources: the localStorage flag set on Start (instant,
     same-device) and NavActive on the fetched meetings (cross-device / after
     refresh). */
  const [navSessionIds, setNavSessionIds] = React.useState<ReadonlySet<string>>(new Set());

  React.useEffect(() => {
    const scan = () => {
      const ids = new Set<string>();
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith("navsession:") && localStorage.getItem(k) === "1") {
            ids.add(k.slice("navsession:".length));
          }
        }
      } catch {
        /* private mode etc. — DB NavActive still covers it */
      }
      setNavSessionIds(ids);
    };
    scan();
    window.addEventListener("navsession-change", scan);
    window.addEventListener("focus", scan);
    return () => {
      window.removeEventListener("navsession-change", scan);
      window.removeEventListener("focus", scan);
    };
  }, []);

  const activeNavIds = React.useMemo(() => {
    const ids = new Set(navSessionIds);
    for (const m of data.allVisibleMeetings ?? []) {
      if (m.NavActive && m._id) ids.add(m._id);
    }
    return ids;
  }, [navSessionIds, data.allVisibleMeetings]);

  const openSiteVisit = () => {
    if (salesDrawer) setSalesVisitOpen(true);
    // Standard attendance. CreateAttendance is the "basic" form
    // (Attendance Type / Location / Remarks — no client). SiteVisitSheet was
    // the other candidate but it ALSO renders a Client Type picker, which is
    // exactly what a client-lookup-disabled agent must not see.
    else setAttendanceOpen(true);
  };

  /* Attend a scheduled meeting → start navigating to the client first. The
     Time In / Time Out is logged from inside the navigate sheet once the
     agent arrives, so the GPS pin lands on the client site — not wherever
     the agent happened to be when they tapped Attend. */
  const openAttendMeeting = (m: Meeting) => {
    setAttendMeeting(m);
    setNavigateMeeting(m);
  };

  const openNavigateMeeting = (m: Meeting) => setNavigateMeeting(m);

  /* "I'm here" inside the navigate sheet → open the sales visit drawer with
     the meeting's client pre-filled. */
  const logVisitFromNav = () => {
    // Navigate can also be opened without Attend — make sure the drawer still
    // gets the client pre-fill.
    if (navigateMeeting) setAttendMeeting(navigateMeeting);
    setNavigateMeeting(null);
    setSalesVisitOpen(true);
  };

  const submitSiteVisit = async (p: SiteVisitPayload) => {
    // Persist through the existing sales flow when available; otherwise surface
    // the payload so nothing is silently dropped.
    if (salesDrawer) {
      setSalesVisitOpen(true);
    } else {
      try {
        const { enqueuePendingLog } = await import("@/lib/offline-store");
        await enqueuePendingLog({
          ReferenceID: data.userDetails?.ReferenceID ?? "",
          Email: data.userDetails?.Email ?? "",
          Type: "Client Visit",
          Status: p.nextAction,
          PhotoURL: p.photoUrl,
          Remarks: p.remarks,
          TSM: data.userDetails?.TSM ?? "",
          SiteVisitAccount: p.clientType === "new" ? "New Client" : "Existing Client",
          Location: p.location,
          date_created: new Date().toISOString(),
          Latitude: p.latitude,
          Longitude: p.longitude,
        } as any);
      } catch {
        /* fall through to the toast below */
      }
    }
    setSiteVisitOpen(false);
    await data.refresh();
    toast.success("Site visit saved. It syncs automatically.");
  };

  // ── First load / error gates ─────────────────────────────────────────────
  if (!booted) return <SplashScreen />;

  if (data.error && !data.loading) {
    return <ErrorOverlay message={data.error} onRetry={data.refresh} />;
  }

  if (data.loading && data.posts.length === 0 && !data.userDetails) {
    return <LoadingSkeleton />;
  }

  // ── Screen routing ───────────────────────────────────────────────────────
  const renderScreen = () => {
    if (viewTimesheet) {
      return <TimesheetDetail data={data} />;
    }
    switch (data.activeTab) {
      case "home":
        return (
          <HomeScreen
            data={data}
            groupVisitJoinable={gvJoinable}
            activeNavMeetingIds={activeNavIds}
            onOpenSiteVisit={openSiteVisit}
            onOpenAttendance={openPrimary}
            onAttendMeeting={salesDrawer ? openAttendMeeting : undefined}
            onNavigateMeeting={openNavigateMeeting}
          />
        );
      case "calendar":
        return (
          <CalendarScreen
            data={data}
            onCreateMeeting={() => setCreateMeetingOpen(true)}
          />
        );
      case "reports":
        return <ReportsScreen data={data} />;
      case "messages":
        return <MessagesScreen data={data} />;
      case "profile":
        return <ProfileScreen data={data} />;
      default:
        return null;
    }
  };

  return (
    <div className="mint-root fixed inset-0 flex flex-col overflow-hidden">
      <SyncBanner
        isOnline={data.isOnline}
        isSyncing={data.isSyncing}
        pendingCount={data.pendingCount}
        onSyncNow={data.syncNow}
      />

      <div className="flex-1 overflow-hidden relative">
        <div key={`${data.activeTab}-${viewTimesheet}`} className="h-full animate-fade-rise">
          {renderScreen()}
        </div>
      </div>

      <LocationFab
        count={data.todayVisits.length}
        bottomOffset={84}
        onClick={() => setQueueOpen(true)}
      />

      <BottomNav
        active={data.activeTab}
        notifCount={data.notifUnreadCount}
        showFab={showFab && !viewTimesheet}
        onChange={(t) => {
          setViewTimesheet(false);
          data.setActiveTab(t);
          if (t === "profile") data.markNotifsRead();
        }}
        onFab={openFab}
      />

      {/* ── Clock In / Clock Out drawer (photo + location only) ────────────── */}
      <ClockDrawer
        open={clockDrawerOpen}
        onClose={() => setClockDrawerOpen(false)}
        userDetails={data.userDetails}
        todayLogs={data.todayLogs}
        officeStart={shift.officeStartTime}
        gracePeriod={shift.gracePeriod}
        onDone={data.refresh}
      />

      {/* ── Site Visit Log bottom sheet ───────────────────────────────────────
          Unreachable: the sales path opens CreateSalesAttenance and the
          standard path opens CreateAttendance. SiteVisitSheet also renders a
          Client Type picker, so it is not a valid standard-attendance screen.
          Left mounted-but-closed so nothing else that depends on it breaks;
          safe to delete once you confirm the two drawers cover the flow. */}
      {lazyReady.siteVisit && (
        <SiteVisitSheet
          open={siteVisitOpen}
          onClose={() => setSiteVisitOpen(false)}
          onSubmit={submitSiteVisit}
          visitCountToday={data.todayVisits.length}
          suggestedAction={nextVisitAction(data.todayLogs)}
        />
      )}

      {/* ── Offline queue ──────────────────────────────────────────────────── */}
      <OfflineQueueSheet
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        isOnline={data.isOnline}
        isSyncing={data.isSyncing}
        onSyncNow={data.syncNow}
        onRefresh={data.refresh}
      />

      {/* ── Existing attendance / site-visit dialogs ───────────────────────── */}
      {lazyReady.attendance && (
      <CreateAttendance
        open={attendanceOpen}
        onOpenChangeAction={setAttendanceOpen}
        formData={attendanceForm}
        onChangeAction={onAttendanceFormChange}
        userDetails={{
          ReferenceID: data.userDetails?.ReferenceID ?? "",
          Email: data.userDetails?.Email ?? "",
          TSM: data.userDetails?.TSM ?? "",
          Manager: data.userDetails?.Manager ?? "",
          faceDescriptors: data.userDetails?.faceDescriptors,
          faceVerificationEnabled: data.userDetails?.faceVerificationEnabled,
        } as any}
        fetchAccountAction={data.refresh}
        setFormAction={setAttendanceForm}
      />
      )}

      {lazyReady.sales && (
      <CreateSalesAttendance
        open={salesDrawerVisible}
        onOpenChangeAction={(o) => {
          setSalesVisitOpen(o);
          if (!o) setAttendMeeting(null);
        }}
        initialClient={
          attendMeeting
            ? {
                companyName: attendMeeting.CompanyName,
                remarks: attendMeeting.Remarks && attendMeeting.Remarks !== "No remarks"
                  ? attendMeeting.Remarks
                  : null,
              }
            : null
        }
        formData={salesForm}
        onChangeAction={onSalesFormChange}
        userDetails={{
          ReferenceID: data.userDetails?.ReferenceID ?? "",
          Email: data.userDetails?.Email ?? "",
          TSM: data.userDetails?.TSM ?? "",
          Role: data.userDetails?.Role ?? "",
          Manager: data.userDetails?.Manager ?? "",
          faceDescriptors: data.userDetails?.faceDescriptors,
          faceVerificationEnabled: data.userDetails?.faceVerificationEnabled,
        } as any}
        fetchAccountAction={data.refresh}
        setFormAction={setSalesForm as any}
        canLookupClients={drawerCfg?.canLookupClients ?? true}
      />
      )}

      {/* ── Meetings ───────────────────────────────────────────────────────── */}
      <MeetingDetailsSheet
        open={data.meetingDialogOpen}
        onClose={() => data.setMeetingDialogOpen(false)}
        meeting={data.selectedMeeting}
        usersMap={data.usersMap}
        logs={data.allVisibleAccounts}
        onNavigate={(m) => {
          data.setMeetingDialogOpen(false);
          setNavigateMeeting(m);
        }}
      />

      {lazyReady.navigate && (
      <NavigateSheet
        open={!!navigateMeeting}
        meeting={navigateMeeting}
        onClose={() => setNavigateMeeting(null)}
        onAttend={salesDrawer ? logVisitFromNav : undefined}
      />
      )}

      <CreateMeetingSheet
        open={createMeetingOpen}
        onClose={() => setCreateMeetingOpen(false)}
        userDetails={data.userDetails}
        onSuccess={data.fetchMeetings}
      />

      {/* ── Log detail ─────────────────────────────────────────────────────── */}
      {lazyReady.dialog && (
      <ActivityDialog
        open={data.dialogOpen}
        onOpenChange={(o: boolean) => {
          data.setDialogOpen(o);
          if (!o) data.setSelectedEvent(null);
        }}
        selectedEvent={data.selectedEvent}
        usersMap={data.usersMap}
      />
      )}

      {/* ── Face registration ──────────────────────────────────────────────── */}
      <Dialog open={data.faceRegisterOpen} onOpenChange={data.setFaceRegisterOpen}>
        <DialogContent className="p-0 rounded-[var(--r-sheet)] max-w-sm w-full mx-auto overflow-hidden border-0 max-h-[92vh] flex flex-col">
          <VisuallyHidden>
            <DialogTitle>Face Registration</DialogTitle>
          </VisuallyHidden>
          <div
            className="px-6 pt-5 pb-5 flex-shrink-0"
            style={{ background: "linear-gradient(180deg, var(--mint-gradient), var(--card))" }}
          >
            <div className="flex items-center gap-3">
              <button
                onClick={() => data.setFaceRegisterOpen(false)}
                aria-label="Close"
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                style={{ background: "var(--mint-soft)", color: "var(--mint-strong)" }}
              >
                <X size={17} />
              </button>
              <div className="flex-1 min-w-0">
                <h2 className="text-[17px] font-black text-[var(--text)] leading-tight">
                  Face Registration
                </h2>
                <p className="text-[11.5px] font-semibold text-[var(--text-muted)] mt-0.5">
                  Biometric setup
                </p>
              </div>
            </div>
          </div>
          <div className="p-5" style={{ background: "var(--bg)" }}>
            <p className="text-[12.5px] font-semibold text-[var(--text-muted)] mb-4 leading-relaxed">
              Look at the camera and take 3 clear photos from different angles. This is what your
              supervisor sees when you clock in.
            </p>
            <CameraLazy
              mode="register"
              onRegisterAction={data.handleFaceRegister}
              onCaptureAction={() => {}}
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function Page() {
  return (
    <ProtectedPageWrapper>
      <UserProvider>
        <FormatProvider>
          <div className="mint-root">
            <ActivityPlanner />
          </div>
        </FormatProvider>
      </UserProvider>
    </ProtectedPageWrapper>
  );
}
