import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import EmojiPicker, { EmojiStyle, Theme } from "emoji-picker-react";
import { PageTransition } from "../components/ui/PageTransition";
import { Avatar } from "../components/ui/Avatar";
import { Modal } from "../components/ui/Modal";
import { Icon } from "../components/ui/Icon";
import { Logo } from "../components/ui/Logo";
import { UnlockGate } from "../components/auth/UnlockGate";
import { useDb } from "../hooks/useDb";
import { useAuthStore } from "../store/authStore";
import { refreshNow, setChatOpen } from "../lib/cloud/sync";
import { fetchOlderMessages } from "../lib/cloud/api";
import { cloudEnabled } from "../lib/cloud/config";
import { useUiStore } from "../store/uiStore";
import { useThemeStore } from "../store/themeStore";
import {
  decryptMessages,
  deleteMessage,
  friendsOf,
  inviteToGroup,
  leaveGroup,
  deleteGroup,
  hideChat,
  markRead,
  reportChat,
  sendMessage,
  setTyping,
  unreadCount,
} from "../lib/chats";
import { getProfile, update as updateDb } from "../lib/db";
import { dayLabel, timeLabel, fullDateLabel } from "../lib/format";
import { toTurkishError } from "../lib/errors";
import { MESSAGE_MAX_LENGTH } from "../lib/security";
import { STATUS_LABELS, effectiveStatus, statusMeta } from "../lib/avatars";
import type { DecryptedMessage } from "../types";

export function ChatPage() {
  const { chatId } = useParams<{ chatId: string }>();
  const db = useDb();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const privateKey = useAuthStore((state) => state.privateKey);
  const signingKey = useAuthStore((state) => state.signingKey);
  const pushToast = useUiStore((state) => state.push);
  const theme = useThemeStore((state) => state.theme);

  const [messages, setMessages] = useState<DecryptedMessage[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [invitees, setInvitees] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [infoMessage, setInfoMessage] = useState<DecryptedMessage | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const chat = chatId ? db.chats[chatId] : null;
  const signature = useMemo(
    () =>
      (chatId ? (db.messages[chatId] ?? []) : [])
        .map((message) => `${message.id}:${message.deleted}`)
        .join(","),
    [db, chatId],
  );

  useEffect(() => {
    if (!chatId || !privateKey || !user) return;
    let cancelled = false;
    decryptMessages(chatId, user.uid, privateKey)
      .then((result) => {
        if (!cancelled) setMessages(result);
      })
      .catch(() => setMessages([]));
    return () => {
      cancelled = true;
    };
  }, [chatId, privateKey, user, signature]);

  useEffect(() => {
    if (!chatId || !user) return;
    try {
      if (unreadCount(chatId, user.uid) > 0) markRead(chatId, user.uid);
    } catch {
      // Üye olunmayan sohbetlerde sessiz geç.
    }
  }, [chatId, user, signature]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, chatId]);

  useEffect(() => {
    if (!chatId || !user) return;
    return () => setTyping(chatId, user.uid, false);
  }, [chatId, user]);

  useEffect(() => {
    setChatOpen(true);
    return () => setChatOpen(false);
  }, []);

  if (!chatId || !user) return null;
  if (!chat) {
    return (
      <PageTransition>
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <p className="t-title">Sohbet bulunamadı</p>
          <p className="mt-2 text-[15px] text-muted">
            Bu sohbet silinmiş veya bağlantı hatalı olabilir.
          </p>
          <Link to="/" className="btn-outline mt-5">
            Sohbetlere dön
          </Link>
        </div>
      </PageTransition>
    );
  }
  if (!chat.members.includes(user.uid)) {
    return (
      <PageTransition>
        <div className="mx-auto max-w-md px-4 py-16 text-center">
          <p className="t-title">Bu sohbete erişiminiz yok</p>
          <p className="mt-2 text-[15px] text-muted">
            Bu sohbetin üyesi değilsiniz.
          </p>
          <Link to="/" className="btn-outline mt-5">
            Sohbetlere dön
          </Link>
        </div>
      </PageTransition>
    );
  }
  if (!privateKey || !signingKey) {
    return (
      <PageTransition>
        <UnlockGate />
      </PageTransition>
    );
  }

  const partnerId = chat.members.find((id) => id !== user.uid);
  const partner = partnerId ? getProfile(partnerId) : null;
  const displayName = chat.type === "group" ? (chat.name ?? "Grup") : (partner?.username ?? "Sohbet");
  const partnerStatus = partner ? statusMeta(effectiveStatus(partner.status, partner.lastSeenAt)) : null;
  const isCreator = chat.createdBy === user.uid;
  const typingIds = Object.entries(db.typing[chat.id] ?? {})
    .filter(([uid, at]) => uid !== user.uid && at > Date.now() - 4000 && chat.members.includes(uid))
    .map(([uid]) => uid);
  const typingName = typingIds.length > 0 ? (getProfile(typingIds[0])?.username ?? "") : "";

  const visibleMessages =
    search && search.trim().length > 0
      ? messages.filter((message) => (message.text ?? "").toLowerCase().includes(search.toLowerCase()))
      : messages;

  async function handleSend(event?: FormEvent) {
    event?.preventDefault();
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setError(null);
    try {
      await sendMessage(chat!.id, user!.uid, value, signingKey);
      setText("");
      setEmojiOpen(false);
      setTyping(chat!.id, user!.uid, false);
      refreshNow();
    } catch (err) {
      setError(toTurkishError(err));
    } finally {
      setSending(false);
    }
  }

  async function loadOlderMessages() {
    if (!chatId || loadingOlder || !cloudEnabled) return;
    const list = db.messages[chatId] ?? [];
    if (list.length === 0) return;
    setLoadingOlder(true);
    setError(null);
    try {
      const older = await fetchOlderMessages(chatId, list[0].timestamp, 50);
      if (older.length > 0) {
        updateDb((draft) => {
          const current = draft.messages[chatId] ?? [];
          const ids = new Set(current.map((item) => item.id));
          const toAdd = older.filter((item) => !ids.has(item.id));
          draft.messages[chatId] = [...toAdd, ...current].sort((a, b) =>
            a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0,
          );
        });
      }
    } catch (err) {
      setError(toTurkishError(err));
    } finally {
      setLoadingOlder(false);
    }
  }

  function readByOthers(timestamp: string): boolean {
    return chat!.members.some(
      (memberId) =>
        memberId !== user!.uid && (db.reads[chat!.id]?.[memberId] ?? 0) >= new Date(timestamp).getTime(),
    );
  }

  function submitReport(event: FormEvent) {
    event.preventDefault();
    try {
      reportChat(user!.uid, chat!.id, partnerId ?? null, reportReason);
      setReportOpen(false);
      setReportReason("");
      pushToast({ title: "Şikayet iletildi" });
    } catch (err) {
      setError(toTurkishError(err));
    }
  }

  const inviteCandidates = friendsOf(user.uid).filter((uid) => !chat.members.includes(uid));

  return (
    <div className="h-full">
      <div className="flex h-full flex-col">
        <div className="flex min-h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-1.5 md:px-4">
          <Link to="/" className="icon-btn md:hidden" aria-label="Sohbetlere dön">
            <Icon name="back" size={20} />
          </Link>
          <Logo size={28} className="hidden shrink-0 md:block" />
          {chat.type === "group" ? (
            <span
              aria-hidden="true"
              className="flex h-11 w-11 shrink-0 items-center justify-center border border-line bg-surface2 font-display text-lg font-semibold"
              style={{ borderRadius: "var(--radius)" }}
            >
              {(chat.name ?? "G").slice(0, 1).toUpperCase()}
            </span>
          ) : (
            <Avatar emoji={partner?.avatarEmoji ?? "🙂"} bg={partner?.avatarBg ?? "grad-1"} size="sm" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-lg font-semibold leading-tight">{displayName}</p>
            {typingIds.length > 0 ? (
              <p className="truncate text-sm font-medium text-primary">{typingName} yazıyor…</p>
            ) : chat.type === "group" ? (
              <p className="truncate text-sm text-muted">{chat.members.length} üye</p>
            ) : partner && partnerStatus ? (
              <p className="flex items-center gap-1.5 truncate text-sm text-muted">
                <span
                  aria-hidden="true"
                  className={`inline-block h-2 w-2 rounded-full ${partnerStatus.dot}`}
                />
                {partnerStatus.label}
                <span className="font-mono">· @{partner.username}</span>
              </p>
            ) : (
              <p className="truncate text-sm text-muted">Sohbet</p>
            )}
          </div>
          <button
            type="button"
            aria-label={search === null ? "Sohbette ara" : "Aramayı kapat"}
            aria-expanded={search !== null}
            onClick={() => setSearch((value) => (value === null ? "" : null))}
            className={["icon-btn", search !== null ? "bg-surface2 text-ink" : ""].join(" ")}
          >
            <Icon name="search" size={20} />
          </button>
          <button
            type="button"
            onClick={() => setReportOpen(true)}
            className="icon-btn"
            aria-label="Sohbet seçenekleri"
          >
            <Icon name="more" size={20} />
          </button>
        </div>

        {search !== null && (
          <div className="border-b border-line bg-surface px-3 py-2 md:px-5">
            <label htmlFor="chat-search" className="sr-only">
              Sohbette ara
            </label>
            <input
              id="chat-search"
              autoFocus
              className="field"
              placeholder="Sohbette ara"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        )}

        <div className="flex-1 space-y-3 overflow-y-auto px-3 py-4 md:px-6">
          {visibleMessages.length > 0 && cloudEnabled && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={() => void loadOlderMessages()}
                disabled={loadingOlder}
                className="btn-ghost text-sm"
              >
                {loadingOlder ? "Yükleniyor…" : "Daha eski mesajları yükle"}
              </button>
            </div>
          )}
          {visibleMessages.length === 0 && (
            <div className="py-12 text-center">
              <p className="t-title">{search ? "Sonuç yok" : "Henüz mesaj yok"}</p>
              <p className="mt-1.5 text-[15px] text-muted">
                {search ? "Başka bir kelime deneyin." : "İlk mesajı siz yazın."}
              </p>
            </div>
          )}
          {visibleMessages.map((message, index) => {
            const mine = message.senderUid === user.uid;
            const previous = visibleMessages[index - 1];
            const showDay = !previous || dayLabel(previous.timestamp) !== dayLabel(message.timestamp);
            const sender = getProfile(message.senderUid);
            const read = mine && !message.deleted ? readByOthers(message.timestamp) : false;
            return (
              <div key={message.id}>
                {showDay && (
                  <div className="my-4 flex items-center gap-3" aria-hidden="true">
                    <span className="h-px flex-1 bg-line" />
                    <span className="font-mono text-xs text-muted">{dayLabel(message.timestamp)}</span>
                    <span className="h-px flex-1 bg-line" />
                  </div>
                )}
                <div className={["group flex gap-2", mine ? "justify-end" : "justify-start"].join(" ")}>
                  {!mine && chat.type === "group" && (
                    <Avatar
                      emoji={sender?.avatarEmoji ?? "🙂"}
                      bg={sender?.avatarBg ?? "grad-1"}
                      size="sm"
                    />
                  )}
                  <div className={["max-w-[85%] md:max-w-[68%]", mine ? "text-right" : ""].join(" ")}>
                    {(mine || chat.type === "group") && (
                      <p className="mb-1 font-mono text-xs text-muted">
                        {mine ? "Siz" : (sender?.username ?? "Bilinmeyen")}
                      </p>
                    )}
                    <div
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setInfoMessage(message);
                      }}
                      onTouchStart={() => {
                        longPressTimer.current = window.setTimeout(() => setInfoMessage(message), 500);
                      }}
                      onTouchMove={() => {
                        if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                      }}
                      onTouchEnd={() => {
                        if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
                        longPressTimer.current = null;
                      }}
                      className={[
                        "relative inline-block border px-3.5 py-2.5 text-left text-base leading-relaxed",
                        mine
                          ? "border-primary bg-primary text-onprimary"
                          : "border-line bg-surface text-ink",
                      ].join(" ")}
                      style={{ borderRadius: "var(--radius)" }}
                    >
                      {message.deleted ? (
                        <span className="italic opacity-80">Bu mesaj silindi</span>
                      ) : message.failed ? (
                        <span className="flex items-center gap-1.5 italic">
                          <Icon name="alert" size={16} />
                          Bu mesaj bu cihazda açılamadı. Anahtarınızı parolanızla açmayı deneyin.
                        </span>
                      ) : (
                        <span className="whitespace-pre-wrap break-words">{message.text}</span>
                      )}
                      <span
                        className={[
                          "mt-1 flex items-center justify-end gap-1.5 font-mono text-xs",
                          mine ? "text-onprimary/80" : "text-muted",
                        ].join(" ")}
                      >
                        {!message.deleted && !message.verified && !message.failed && (
                          <span
                            title="Gönderen doğrulanamadı"
                            aria-label="Gönderen doğrulanamadı"
                            className="text-danger"
                          >
                            <Icon name="alert" size={13} />
                          </span>
                        )}
                        {timeLabel(message.timestamp)}
                        {mine && !message.deleted && (
                          <span
                            title={read ? "Okundu" : "Gönderildi"}
                            aria-label={read ? "Okundu" : "Gönderildi"}
                          >
                            <Icon name={read ? "checkCheck" : "check"} size={14} />
                          </span>
                        )}
                      </span>
                      {mine && !message.deleted && (
                        <button
                          type="button"
                          onClick={() => deleteMessage(chat.id, message.id, user.uid)}
                          className="absolute -left-12 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted hover:text-danger md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                          title="Mesajı sil"
                          aria-label="Mesajı sil"
                        >
                          <Icon name="trash" size={17} />
                        </button>
                      )}
                    </div>
                    {!message.verified && !message.deleted && !message.failed && (
                      <p className="mt-1 flex items-center justify-end gap-1 text-sm text-danger">
                        <Icon name="alert" size={14} />
                        İmza doğrulanamadı
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {error && (
          <p
            role="alert"
            className="mx-3 mb-1 border-l-4 border-danger bg-surface px-3 py-2 text-sm text-danger md:mx-5"
          >
            {error}
          </p>
        )}

        <form
          onSubmit={handleSend}
          className="relative shrink-0 border-t border-line bg-surface px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:px-4"
        >
          {emojiOpen && (
            <div className="absolute bottom-full left-2 z-30 mb-1 md:left-4">
              <EmojiPicker
                theme={theme === "light" ? Theme.LIGHT : Theme.DARK}
                onEmojiClick={(data) => setText((value) => `${value}${data.emoji}`)}
                height={320}
                width="100%"
                emojiStyle={EmojiStyle.NATIVE}
              />
            </div>
          )}
          <div className="flex items-end gap-1.5">
            <button
              type="button"
              onClick={() => setEmojiOpen((value) => !value)}
              className="icon-btn"
              aria-label="Emoji ekle"
              aria-expanded={emojiOpen}
            >
              <Icon name="smile" size={20} />
            </button>
            <label htmlFor="message-input" className="sr-only">
              Mesaj yaz
            </label>
            <textarea
              id="message-input"
              ref={inputRef}
              value={text}
              rows={1}
              maxLength={MESSAGE_MAX_LENGTH}
              enterKeyHint="send"
              onChange={(event) => {
                setText(event.target.value);
                setTyping(chat.id, user.uid, event.target.value.trim().length > 0);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Mesaj yaz…"
              className="field max-h-32 min-h-[2.75rem]"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="btn-primary h-11 w-11 shrink-0 !px-0"
              aria-label={sending ? "Gönderiliyor" : "Gönder"}
              title={sending ? "Gönderiliyor…" : "Gönder"}
            >
              <Icon name="send" size={19} />
            </button>
          </div>
        </form>
      </div>

      <Modal open={reportOpen} onClose={() => setReportOpen(false)} title="Sohbet seçenekleri">
        <div className="space-y-4">
          {chat.type === "group" && isCreator && (
            <button
              type="button"
              onClick={() => {
                setReportOpen(false);
                setInviteOpen(true);
              }}
              className="btn-outline w-full justify-start"
            >
              <Icon name="users" size={20} />
              Üye davet et
            </button>
          )}
          <form onSubmit={submitReport} className="space-y-2.5">
            <label htmlFor="report-reason" className="t-meta block">
              Şikayet sebebi
            </label>
            <textarea
              id="report-reason"
              className="field min-h-24"
              placeholder="Neyi şikayet ediyorsunuz?"
              maxLength={500}
              value={reportReason}
              onChange={(event) => setReportReason(event.target.value)}
            />
            <button type="submit" className="btn-primary w-full">
              Şikayet et
            </button>
          </form>
          {chat.type === "group" && (
            <button
              type="button"
              onClick={() => {
                try {
                  if (isCreator) deleteGroup(chat.id);
                  else leaveGroup(chat.id, user.uid);
                  setReportOpen(false);
                  navigate("/");
                } catch (err) {
                  setError(toTurkishError(err));
                }
              }}
              className="btn-outline w-full border-danger/50 text-danger hover:bg-danger/10"
            >
              {isCreator ? "Grubu sil" : "Gruptan ayrıl"}
            </button>
          )}
          {chat.type === "direct" && (
            <button
              type="button"
              onClick={() => {
                setReportOpen(false);
                setDeleteOpen(true);
              }}
              className="btn-outline w-full border-danger/50 text-danger hover:bg-danger/10"
            >
              <Icon name="trash" size={18} />
              Sohbeti sil
            </button>
          )}
        </div>
      </Modal>

      <Modal open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Sohbeti sil">
        <div className="space-y-4">
          <p className="text-[15px] text-muted">
            Bu sohbet sizin için silinecek. Karşı tarafın mesajları etkilenmez; yeni mesaj
            gelirse sohbet taze olarak görünür.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setDeleteOpen(false)}
              className="btn-outline flex-1"
            >
              İptal
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  hideChat(chat.id, user.uid);
                  setDeleteOpen(false);
                  pushToast({ title: "Sohbet silindi" });
                  navigate("/");
                } catch (err) {
                  setError(toTurkishError(err));
                }
              }}
              className="btn-primary flex-1 bg-danger border-danger hover:bg-danger/90"
            >
              Sil
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={infoMessage !== null} onClose={() => setInfoMessage(null)} title="Mesaj bilgisi">
        {infoMessage && (
          <div className="space-y-2 text-[15px]">
            <p>
              <span className="text-muted">Gönderen:</span>{" "}
              {infoMessage.senderUid === user?.uid
                ? "Siz"
                : (getProfile(infoMessage.senderUid)?.username ?? "Bilinmeyen")}
            </p>
            <p>
              <span className="text-muted">Saat:</span> {fullDateLabel(infoMessage.timestamp)}
            </p>
            {infoMessage.senderUid === user?.uid && !infoMessage.deleted && (
              <p>
                <span className="text-muted">Durum:</span>{" "}
                {readByOthers(infoMessage.timestamp) ? "Okundu" : "Gönderildi"}
              </p>
            )}
            {!infoMessage.deleted && (
              <p>
                <span className="text-muted">İmza:</span>{" "}
                {infoMessage.verified ? "Doğrulandı" : "Doğrulanamadı"}
              </p>
            )}
          </div>
        )}
      </Modal>
      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Üye davet et">
        {inviteCandidates.length === 0 ? (
          <p className="text-[15px] text-muted">Davet edilecek arkadaş yok.</p>
        ) : (
          <div className="space-y-1">
            {inviteCandidates.map((uid) => {
              const profile = getProfile(uid);
              if (!profile) return null;
              return (
                <label
                  key={uid}
                  className="flex min-h-11 cursor-pointer items-center gap-3 px-2 py-2 hover:bg-surface2"
                >
                  <input
                    type="checkbox"
                    checked={invitees.includes(uid)}
                    onChange={() =>
                      setInvitees((current) =>
                        current.includes(uid) ? current.filter((id) => id !== uid) : [...current, uid],
                      )
                    }
                    className="h-5 w-5 accent-[rgb(var(--primary))]"
                  />
                  <Avatar emoji={profile.avatarEmoji} bg={profile.avatarBg} size="sm" />
                  <span className="text-[15px]">{profile.username}</span>
                </label>
              );
            })}
            <button
              type="button"
              onClick={() => {
                try {
                  inviteToGroup(chat.id, invitees, user.uid);
                  setInvitees([]);
                  setInviteOpen(false);
                  pushToast({ title: "Davet gönderildi" });
                } catch (err) {
                  pushToast({ title: "Davet gönderilemedi", message: toTurkishError(err) });
                }
              }}
              className="btn-primary mt-2 w-full"
            >
              Davet gönder
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
