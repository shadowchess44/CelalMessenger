import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageTransition } from "../components/ui/PageTransition";
import { Avatar } from "../components/ui/Avatar";
import { Icon } from "../components/ui/Icon";
import { NewChatModal } from "../components/social/NewChatModal";
import { useDb } from "../hooks/useDb";
import { useAuthStore } from "../store/authStore";
import { decryptedPreviewKey } from "../lib/preview";
import {
  acceptGroupInvite,
  decryptMessageText,
  rejectGroupInvite,
  unreadCount,
} from "../lib/chats";
import { chatPartner, displayNameFor, getProfile, listChats } from "../lib/db";
import { listTimeLabel } from "../lib/format";
import { STATUS_LABELS, effectiveStatus, statusMeta } from "../lib/avatars";

export function ChatsPage() {
  const db = useDb();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const privateKey = useAuthStore((state) => state.privateKey);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<"search" | "requests" | "group">("search");
  const [previews, setPreviews] = useState<Record<string, string>>({});

  const chats = useMemo(() => (user ? listChats(user.uid) : []), [db, user]);
  const incomingRequests = useMemo(
    () =>
      user
        ? Object.values(db.friendships).filter(
            (item) => item.users.includes(user.uid) && item.requestedBy !== user.uid && item.status === "pending",
          )
        : [],
    [db, user],
  );
  const signature = decryptedPreviewKey(db);

  useEffect(() => {
    if (!user || !privateKey) return;
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const chat of chats) {
        const last = db.messages[chat.id]?.at(-1);
        if (!last) continue;
        if (last.deleted) {
          next[chat.id] = "Mesaj silindi";
          continue;
        }
        const text = await decryptMessageText(last, user.uid, privateKey);
        next[chat.id] = text ? text.replace(/\s+/g, " ").slice(0, 80) : "Mesaj";
      }
      if (!cancelled) setPreviews(next);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, privateKey, user?.uid, chats.length]);

  if (!user) return null;
  const invites = Object.values(db.groupInvites).filter(
    (invite) => invite.invitedUid === user.uid && invite.status === "pending",
  );

  return (
    <PageTransition>
      <div className="mx-auto max-w-2xl px-4 py-5 md:px-6 md:py-8">
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="t-meta">{chats.length} sohbet</p>
          <button
            type="button"
            onClick={() => {
              setModalTab("search");
              setModalOpen(true);
            }}
            className="btn-primary px-3.5"
          >
            <Icon name="plus" size={18} />
            Yeni sohbet
          </button>
        </div>

        {invites.length > 0 && (
          <section aria-label="Grup davetleri" className="mb-5 space-y-2">
            <p className="t-meta">Grup davetleri</p>
            {invites.map((invite) => {
              const chat = db.chats[invite.chatId];
              const inviter = getProfile(invite.invitedBy);
              return (
                <div
                  key={invite.id}
                  className="card flex flex-wrap items-center gap-3 border-l-4 border-l-primary p-3"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center border border-line bg-surface2 text-muted">
                    <Icon name="users" size={20} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">
                      {chat?.name ?? "Grup daveti"}
                    </p>
                    <p className="text-sm text-muted">
                      {inviter ? `@${inviter.username} davet etti` : "Grup daveti"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => acceptGroupInvite(invite.id)}
                      className="btn-primary px-3.5 text-sm"
                    >
                      Katıl
                    </button>
                    <button
                      type="button"
                      onClick={() => rejectGroupInvite(invite.id)}
                      className="btn-ghost px-3 text-sm"
                    >
                      Ret
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {incomingRequests.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setModalTab("requests");
              setModalOpen(true);
            }}
            className="mb-4 flex w-full items-center gap-3 border-l-4 border-l-primary bg-surface px-3 py-3 text-left"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-line bg-surface2 text-primary">
              <Icon name="userPlus" size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">
                {incomingRequests.length} bekleyen arkadaşlık isteği
              </span>
              <span className="block text-sm text-muted">Görüntüle ve yanıtla</span>
            </span>
            <Icon name="back" size={18} className="shrink-0 rotate-180 text-muted" />
          </button>
        )}

        {chats.length === 0 ? (
          <div className="card border-dashed px-6 py-12 text-center">
            <p className="t-title">Henüz sohbet yok</p>
            <p className="mt-2 text-[15px] text-muted">Kişi ekleyerek başlayın.</p>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="btn-primary mt-5 px-5"
            >
              <Icon name="plus" size={18} />
              Kişi ekle
            </button>
          </div>
        ) : (
          <ul className="card divide-y divide-line overflow-hidden">
            {chats.map((chat) => {
              const partner = chatPartner(chat, user.uid);
              const name = displayNameFor(chat, user.uid);
              const unread = unreadCount(chat.id, user.uid);
              const last = db.messages[chat.id]?.at(-1);
              const status = partner ? statusMeta(effectiveStatus(partner.status, partner.lastSeenAt)) : null;
              return (
                <li key={chat.id}>
                  <button
                    type="button"
                    onClick={() => navigate(`/sohbet/${chat.id}`)}
                    aria-label={`${name}${unread > 0 ? `, ${unread} okunmamış mesaj` : ""}`}
                    className={[
                      "flex min-h-[72px] w-full items-center gap-3 border-l-4 px-3 py-3 text-left transition-colors hover:bg-surface2/70",
                      unread > 0 ? "border-l-primary bg-surface2/50" : "border-l-transparent",
                    ].join(" ")}
                  >
                    {chat.type === "group" ? (
                      <span
                        aria-hidden="true"
                        className="flex h-11 w-11 shrink-0 items-center justify-center border border-line bg-surface2 font-display text-lg font-semibold text-ink"
                        style={{ borderRadius: "var(--radius)" }}
                      >
                        {(chat.name ?? "G").slice(0, 1).toUpperCase()}
                      </span>
                    ) : (
                      <Avatar
                        emoji={partner?.avatarEmoji ?? "🙂"}
                        bg={partner?.avatarBg ?? "grad-1"}
                        size="sm"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <p
                          className={[
                            "min-w-0 flex-1 truncate text-base",
                            unread > 0 ? "font-bold text-ink" : "font-semibold text-ink",
                          ].join(" ")}
                        >
                          {name}
                        </p>
                        {last && (
                          <span className="shrink-0 font-mono text-xs text-muted">
                            {listTimeLabel(last.timestamp)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2">
                        <p
                          className={[
                            "min-w-0 flex-1 truncate text-base",
                            unread > 0 ? "font-medium text-ink" : "text-muted",
                          ].join(" ")}
                        >
                          {previews[chat.id] ?? (last ? (privateKey ? "Mesaj" : "Kilitli") : "Henüz mesaj yok")}
                        </p>
                        {unread > 0 && (
                          <span className="flex shrink-0 items-center gap-1 font-mono text-xs font-semibold text-primary">
                            <span aria-hidden="true" className="h-2 w-2 bg-primary" />
                            {unread > 99 ? "99+" : unread} yeni
                          </span>
                        )}
                      </div>
                      {status && partner && (
                        <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
                          <span
                            aria-hidden="true"
                            className={`inline-block h-2 w-2 rounded-full ${status.dot}`}
                          />
                          {status.label}
                          <span className="font-mono">· @{partner.username}</span>
                        </p>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <NewChatModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onOpenChat={(chatId) => navigate(`/sohbet/${chatId}`)}
        initialTab={modalTab}
      />
    </PageTransition>
  );
}
