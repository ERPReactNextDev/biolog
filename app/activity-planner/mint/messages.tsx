"use client";

/* ============================================================================
   MESSAGES — direct chat list + conversation view
   ----------------------------------------------------------------------------
   Backed by the shared Supabase `conversations` / `messages` tables (same
   schema Taskflow's message inbox uses), so chats are interoperable.
   ========================================================================== */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  Loader2,
  MessageSquare,
  Paperclip,
  Search,
  Send,
  User,
} from "lucide-react";
import { Card, SectionLabel } from "./ui";
import type { ActivityData } from "./data";

interface MessageMeta {
  url?: string;
  name?: string;
  mime?: string;
  size?: number;
  type?: string;
}

interface ChatMessage {
  id: string;
  sender_id: string;
  content: string;
  created_at: string;
  is_edited?: boolean;
  message_type?: string;
  meta?: MessageMeta | null;
}

interface Conversation {
  id: string;
  other_id: string | null;
  other_name: string;
  last_message_at: string | null;
  last_message: string | null;
  last_sender_id: string | null;
  unread?: boolean;
}

interface Contact {
  ReferenceID: string;
  Firstname: string;
  Lastname: string;
  profilePicture?: string;
  Position?: string;
  Role?: string;
  Department?: string;
  Connection?: string;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;

function Avatar({
  name,
  src,
  size = 40,
}: {
  name: string;
  src?: string | null;
  size?: number;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        className="rounded-full object-cover shrink-0"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <div
      className="rounded-full flex items-center justify-center font-black shrink-0"
      style={{
        width: size,
        height: size,
        background: "var(--mint-soft)",
        color: "var(--mint-strong)",
        fontSize: size * 0.36,
      }}
    >
      {initials || <User size={size * 0.45} />}
    </div>
  );
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  return d.toLocaleDateString("en-PH", { month: "short", day: "numeric" });
}

function fmtBytes(n?: number): string {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function MessagesScreen({ data }: { data: ActivityData }) {
  const me = data.userDetails?.ReferenceID ?? "";
  const meName = data.userDetails
    ? `${data.userDetails.Firstname} ${data.userDetails.Lastname}`.trim()
    : "";
  const mePic = data.userDetails?.profilePicture;

  const [view, setView] = useState<"list" | "chat">("list");
  const [chat, setChat] = useState<{ otherId: string; name: string; pic?: string } | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sendError, setSendError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /* ── Data fetching ─────────────────────────────────────────────────── */
  const fetchConversations = useCallback(async () => {
    if (!me) return;
    setLoadingList(true);
    try {
      const res = await fetch(`/api/messages/list?user=${encodeURIComponent(me)}`);
      const j = await res.json();
      setConversations(j.conversations || []);
    } catch {
      /* silent */
    } finally {
      setLoadingList(false);
    }
  }, [me]);

  const fetchContacts = useCallback(async () => {
    if (!me) return;
    try {
      const res = await fetch(`/api/messages/contacts?user=${encodeURIComponent(me)}`);
      const j = await res.json();
      setContacts(j.contacts || []);
    } catch {
      /* silent */
    }
  }, [me]);

  const fetchMessages = useCallback(
    async (otherId: string) => {
      if (!me || !otherId) return;
      try {
        const res = await fetch(
          `/api/messages?user1=${encodeURIComponent(me)}&user2=${encodeURIComponent(otherId)}`
        );
        const j = await res.json();
        setMessages(j.messages || []);
      } catch {
        /* silent */
      }
    },
    [me]
  );

  useEffect(() => {
    fetchConversations();
    fetchContacts();
  }, [fetchConversations, fetchContacts]);

  /* Poll while a chat is open; refresh the list periodically on the list view */
  useEffect(() => {
    if (view !== "chat" || !chat) return;
    const t = setInterval(() => fetchMessages(chat.otherId), 5000);
    return () => clearInterval(t);
  }, [view, chat, fetchMessages]);

  useEffect(() => {
    if (view !== "list") return;
    const t = setInterval(fetchConversations, 15000);
    return () => clearInterval(t);
  }, [view, fetchConversations]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, view]);

  /* ── Actions ────────────────────────────────────────────────────────── */
  const openChat = (otherId: string, name: string, pic?: string) => {
    setChat({ otherId, name, pic });
    setView("chat");
    setMessages([]);
    setDraft("");
    setSendError("");
    setLoadingMsgs(true);
    fetchMessages(otherId).finally(() => setLoadingMsgs(false));
  };

  const sendText = async () => {
    const text = draft.trim();
    if (!text || !chat || sending) return;
    setSending(true);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sender_id: me, receiver_id: chat.otherId, content: text }),
      });
      if (res.ok) {
        setDraft("");
        await fetchMessages(chat.otherId);
        fetchConversations();
      }
    } catch {
      /* silent */
    } finally {
      setSending(false);
    }
  };

  const sendFile = async (file: File) => {
    if (!chat || uploading || sending) return;
    setSendError("");
    if (file.size > MAX_FILE_BYTES) {
      setSendError("File too large — maximum 5MB");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("sender_id", me);
      fd.append("receiver_id", chat.otherId);
      fd.append("content", draft.trim());
      fd.append("file", file);
      const res = await fetch("/api/messages", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSendError(j.error || "Failed to send file");
        return;
      }
      setDraft("");
      await fetchMessages(chat.otherId);
      fetchConversations();
    } catch {
      setSendError("Failed to send file");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  /* ── Derived list data ──────────────────────────────────────────────── */
  const convOtherIds = useMemo(
    () => new Set(conversations.map((c) => c.other_id).filter(Boolean)),
    [conversations]
  );
  const contactName = (c: Contact) => `${c.Firstname} ${c.Lastname}`.trim();

  const q = search.trim().toLowerCase();
  const filteredConvs = conversations.filter(
    (c) =>
      !q ||
      c.other_name.toLowerCase().includes(q) ||
      (c.other_id ?? "").toLowerCase().includes(q)
  );
  const filteredContacts = contacts.filter(
    (c) =>
      !convOtherIds.has(c.ReferenceID) &&
      (!q ||
        contactName(c).toLowerCase().includes(q) ||
        c.ReferenceID.toLowerCase().includes(q) ||
        (c.Department ?? "").toLowerCase().includes(q))
  );

  const convPicFor = (otherId: string | null) =>
    contacts.find((c) => c.ReferenceID === otherId)?.profilePicture;

  /* ── Render ─────────────────────────────────────────────────────────── */
  return (
    <div className="flex flex-col h-full bg-[var(--bg)]">
      {view === "list" ? (
        <>
          {/* Header */}
          <div className="px-5 pt-12 pb-4 flex-shrink-0">
            <SectionLabel>Messages</SectionLabel>
            <h1 className="text-[23px] font-black text-[var(--text)] leading-tight tracking-tight mt-1">
              Chats
            </h1>
          </div>

          <div className="px-5 pb-3 flex-shrink-0">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)] pointer-events-none"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search chats or people…"
                className="w-full min-h-[44px] pl-10 pr-4 rounded-[var(--r-btn)] border border-[var(--border-strong)] bg-[var(--card)] text-[13px] font-semibold text-[var(--text)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--mint)] transition-colors"
              />
            </div>
          </div>

          <div className="flex-1 mint-scroll px-5 pb-8 flex flex-col gap-4">
            {/* Conversations */}
            <div>
              <SectionLabel className="mb-2">Recent chats</SectionLabel>
              {loadingList && conversations.length === 0 ? (
                <div className="flex justify-center py-8">
                  <Loader2 size={20} className="animate-spin text-[var(--mint)]" />
                </div>
              ) : filteredConvs.length === 0 ? (
                <Card className="p-4">
                  <p className="text-[12px] font-semibold text-[var(--text-faint)] text-center">
                    {q ? "No chats match your search." : "No conversations yet — start one below."}
                  </p>
                </Card>
              ) : (
                <Card className="divide-y divide-[var(--border)]">
                  {filteredConvs.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        openChat(c.other_id ?? "", c.other_name, convPicFor(c.other_id))
                      }
                      className="w-full flex items-center gap-3 px-3.5 py-3 text-left active:bg-[var(--mint-soft)] transition-colors"
                    >
                      <div className="relative shrink-0">
                        <Avatar name={c.other_name} src={convPicFor(c.other_id)} size={42} />
                        {c.unread && (
                          <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-[var(--alert)] border-2 border-[var(--card)]" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[13px] font-extrabold text-[var(--text)] truncate">
                            {c.other_name}
                          </p>
                          <span className="mint-num text-[10px] font-bold text-[var(--text-faint)] shrink-0">
                            {fmtTime(c.last_message_at)}
                          </span>
                        </div>
                        <p className="text-[11.5px] font-medium text-[var(--text-muted)] truncate mt-0.5">
                          {c.last_sender_id === me ? "You: " : ""}
                          {c.last_message || "No messages yet"}
                        </p>
                      </div>
                    </button>
                  ))}
                </Card>
              )}
            </div>

            {/* New chat — everyone else in the directory */}
            <div>
              <SectionLabel className="mb-2">Start a chat</SectionLabel>
              {filteredContacts.length === 0 ? (
                <Card className="p-4">
                  <p className="text-[12px] font-semibold text-[var(--text-faint)] text-center">
                    {q ? "No people match your search." : "No other active users found."}
                  </p>
                </Card>
              ) : (
                <Card className="divide-y divide-[var(--border)]">
                  {filteredContacts.slice(0, 50).map((c) => {
                    const online =
                      (c.Connection ?? "").toString().toLowerCase() === "online";
                    return (
                      <button
                        key={c.ReferenceID}
                        type="button"
                        onClick={() =>
                          openChat(c.ReferenceID, contactName(c), c.profilePicture)
                        }
                        className="w-full flex items-center gap-3 px-3.5 py-3 text-left active:bg-[var(--mint-soft)] transition-colors"
                      >
                        <div className="relative shrink-0">
                          <Avatar name={contactName(c)} src={c.profilePicture} size={42} />
                          <span
                            className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[var(--card)]"
                            style={{ background: online ? "var(--mint)" : "var(--text-faint)" }}
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[13px] font-extrabold text-[var(--text)] truncate">
                            {contactName(c)}
                          </p>
                          <p className="text-[11px] font-semibold text-[var(--text-muted)] truncate mt-0.5">
                            {[c.Position || c.Role, c.Department].filter(Boolean).join(" · ") ||
                              c.ReferenceID}
                          </p>
                        </div>
                        <MessageSquare size={15} className="text-[var(--text-faint)] shrink-0" />
                      </button>
                    );
                  })}
                </Card>
              )}
            </div>
          </div>
        </>
      ) : (
        /* ── Chat view ─────────────────────────────────────────────────── */
        <>
          <div className="px-4 pt-12 pb-3 flex-shrink-0 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--card)]">
            <button
              type="button"
              onClick={() => {
                setView("list");
                setChat(null);
                fetchConversations();
              }}
              aria-label="Back to chats"
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 active:bg-[var(--mint-soft)]"
              style={{ color: "var(--text)" }}
            >
              <ChevronLeft size={20} />
            </button>
            <Avatar name={chat?.name ?? "?"} src={chat?.pic} size={36} />
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-extrabold text-[var(--text)] truncate">
                {chat?.name}
              </p>
              <p className="text-[10.5px] font-semibold text-[var(--text-faint)] truncate">
                {chat?.otherId}
              </p>
            </div>
          </div>

          <div
            ref={scrollRef}
            className="flex-1 mint-scroll px-4 py-3 flex flex-col gap-2 overflow-y-auto"
          >
            {loadingMsgs && messages.length === 0 ? (
              <div className="flex justify-center py-10">
                <Loader2 size={20} className="animate-spin text-[var(--mint)]" />
              </div>
            ) : messages.length === 0 ? (
              <Card className="p-4 mx-auto mt-6">
                <p className="text-[12px] font-semibold text-[var(--text-faint)] text-center">
                  No messages yet — say hello.
                </p>
              </Card>
            ) : (
              messages.map((m) => {
                const mine = m.sender_id === me;
                const isImage =
                  m.message_type === "image" || m.meta?.type?.startsWith("image/");
                return (
                  <div
                    key={m.id}
                    className={`flex ${mine ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className="max-w-[78%] rounded-[16px] px-3.5 py-2.5 shadow-[var(--sh-card)]"
                      style={{
                        background: mine ? "var(--mint-btn)" : "var(--card)",
                        color: mine ? "#fff" : "var(--text)",
                        border: mine ? "none" : "1px solid var(--border)",
                        borderBottomRightRadius: mine ? 4 : 16,
                        borderBottomLeftRadius: mine ? 16 : 4,
                      }}
                    >
                      {isImage && m.meta?.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={m.meta.url}
                          alt={m.meta.name || "attachment"}
                          className="rounded-[10px] max-w-full mb-1"
                        />
                      ) : m.meta?.url ? (
                        <a
                          href={m.meta.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1.5 text-[12px] font-bold underline mb-1"
                        >
                          <Paperclip size={12} />
                          {m.meta.name || "Attachment"}
                          {m.meta.size ? ` · ${fmtBytes(m.meta.size)}` : ""}
                        </a>
                      ) : null}
                      {m.content && (
                        <p className="text-[13px] font-semibold leading-snug whitespace-pre-wrap break-words">
                          {m.content}
                        </p>
                      )}
                      <p
                        className="text-[9.5px] font-bold mt-1 text-right"
                        style={{ color: mine ? "rgba(255,255,255,.75)" : "var(--text-faint)" }}
                      >
                        {fmtTime(m.created_at)}
                        {m.is_edited ? " · edited" : ""}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Composer */}
          <div
            className="px-4 pt-2.5 pb-4 flex-shrink-0 border-t border-[var(--border)] bg-[var(--card)]"
            style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
          >
            {sendError && (
              <p className="text-[11px] font-bold text-[var(--clay-ink)] mb-2">{sendError}</p>
            )}
            <div className="flex items-end gap-2">
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) sendFile(f);
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading || sending}
                aria-label="Attach file"
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 active:bg-[var(--mint-soft)] disabled:opacity-40"
                style={{ color: "var(--text-muted)", background: "var(--bg)" }}
              >
                {uploading ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : (
                  <Paperclip size={17} />
                )}
              </button>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendText();
                  }
                }}
                placeholder={chat ? `Message ${chat.name}…` : "Message…"}
                className="flex-1 min-h-[42px] px-4 rounded-full border border-[var(--border-strong)] bg-[var(--bg)] text-[13px] font-semibold text-[var(--text)] placeholder:text-[var(--text-faint)] outline-none focus:border-[var(--mint)] transition-colors"
              />
              <button
                type="button"
                onClick={sendText}
                disabled={!draft.trim() || sending}
                aria-label="Send"
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-all active:scale-95 disabled:opacity-40"
                style={{ background: "var(--mint-btn)", color: "#fff" }}
              >
                {sending ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : (
                  <Send size={17} />
                )}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
