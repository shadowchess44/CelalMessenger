import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Modal } from "../ui/Modal";
import { Avatar } from "../ui/Avatar";
import { Icon } from "../ui/Icon";
import { useDb } from "../../hooks/useDb";
import { useAuthStore } from "../../store/authStore";
import {
  acceptFriendRequest,
  createGroup,
  friendsOf,
  openDirectChat,
  rejectFriendRequest,
  searchUser,
  sendFriendRequest,
} from "../../lib/chats";
import { toTurkishError } from "../../lib/errors";
import { GROUP_NAME_MAX_LENGTH } from "../../lib/security";
import { useUiStore } from "../../store/uiStore";
import { STATUS_LABELS, effectiveStatus, statusMeta } from "../../lib/avatars";

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenChat: (chatId: string) => void;
  initialTab?: "search" | "requests" | "group";
}

export function NewChatModal({ open, onClose, onOpenChat, initialTab }: Props) {
  const db = useDb();
  const user = useAuthStore((state) => state.user);
  const pushToast = useUiStore((state) => state.push);
  const [tab, setTab] = useState<"search" | "requests" | "group">(initialTab ?? "search");
  useEffect(() => {
    if (open) setTab(initialTab ?? "search");
  }, [open, initialTab]);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    if (!user) return;
    const trimmed = query.trim().toLowerCase();
    if (trimmed.length < 3) {
      setResult(null);
      return;
    }
    const found = searchUser(trimmed);
    if (!found || found.uid === user.uid) {
      setResult(null);
      return;
    }
    setResult(found.uid);
    setError(null);
  }, [query, user]);
  const [groupName, setGroupName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const friends = useMemo(() => (user ? friendsOf(user.uid) : []), [db, user]);
  if (!user) return null;

  const incoming = Object.values(db.friendships).filter(
    (item) => item.users.includes(user.uid) && item.requestedBy !== user.uid && item.status === "pending",
  );
  const outgoing = Object.values(db.friendships).filter(
    (item) => item.users.includes(user.uid) && item.requestedBy === user.uid && item.status === "pending",
  );

  function runSearch(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const found = searchUser(query);
    if (!found) {
      setResult(null);
      setError("Kullanıcı bulunamadı.");
      return;
    }
    if (found.uid === user!.uid) {
      setResult(null);
      setError("Bu sizsiniz.");
      return;
    }
    setResult(found.uid);
  }

  function openChatWith(targetUid: string) {
    try {
      onOpenChat(openDirectChat(user!.uid, targetUid).id);
      onClose();
    } catch (err) {
      setError(toTurkishError(err));
    }
  }

  function handleConnect(targetUid: string) {
    try {
      const existing = Object.values(db.friendships).find(
        (item) => item.users.includes(targetUid) && item.users.includes(user!.uid),
      );
      if (existing?.status === "accepted") {
        openChatWith(targetUid);
        return;
      }
      if (existing) {
        pushToast({ title: "İstek zaten gönderildi" });
        return;
      }
      sendFriendRequest(user!.uid, targetUid);
      pushToast({ title: "İstek gönderildi" });
      setError(null);
    } catch (err) {
      setError(toTurkishError(err));
    }
  }

  function handleCreateGroup(event: FormEvent) {
    event.preventDefault();
    try {
      const chat = createGroup(user!.uid, groupName, selected);
      pushToast({ title: "Grup oluşturuldu", message: "Davetler gönderildi." });
      setGroupName("");
      setSelected([]);
      onOpenChat(chat.id);
      onClose();
    } catch (err) {
      setError(toTurkishError(err));
    }
  }

  const resultProfile = result ? db.users[result]?.profile : null;

  const TABS: { id: typeof tab; label: string }[] = [
    { id: "search", label: "Kişi ara" },
    { id: "requests", label: `İstekler${incoming.length ? ` (${incoming.length})` : ""}` },
    { id: "group", label: "Grup" },
  ];

  return (
    <Modal open={open} onClose={onClose} title="Yeni sohbet" wide>
      <div
        role="tablist"
        aria-label="Yeni sohbet seçenekleri"
        className="mb-4 flex gap-1 border-b border-line"
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={[
              "-mb-px min-h-11 flex-1 border-b-2 px-2 text-sm font-medium transition-colors",
              tab === item.id
                ? "border-primary text-ink"
                : "border-transparent text-muted hover:text-ink",
            ].join(" ")}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "search" && (
        <div>
          <form onSubmit={runSearch} className="flex gap-2">
            <label htmlFor="user-search" className="sr-only">
              Kullanıcı adı
            </label>
            <input
              id="user-search"
              className="field"
              placeholder="kullanıcı_adı"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button type="submit" className="btn-primary shrink-0 px-4">
              Ara
            </button>
          </form>

          {resultProfile && (
            <div className="mt-3 flex items-center gap-3 border border-line bg-surface2 p-3">
              <Avatar emoji={resultProfile.avatarEmoji} bg={resultProfile.avatarBg} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold">{resultProfile.username}</p>
                <p className="truncate text-sm text-muted">{resultProfile.bio || "Öğrenci"}</p>
              </div>
              <button
                type="button"
                onClick={() => handleConnect(resultProfile.uid)}
                className="btn-primary shrink-0 px-3.5 text-sm"
              >
                {friends.includes(resultProfile.uid) ? "Sohbet" : "İstek"}
              </button>
            </div>
          )}

          {friends.length > 0 && (
            <div className="mt-5">
              <p className="t-meta mb-2">Arkadaşlar</p>
              <ul className="divide-y divide-line border border-line">
                {friends.map((uid) => {
                  const profile = db.users[uid]?.profile;
                  if (!profile) return null;
                  const status = statusMeta(effectiveStatus(profile.status, profile.lastSeenAt));
                  return (
                    <li key={uid}>
                      <button
                        type="button"
                        onClick={() => openChatWith(uid)}
                        className="flex min-h-14 w-full items-center gap-3 px-2.5 py-2 text-left hover:bg-surface2"
                      >
                        <Avatar emoji={profile.avatarEmoji} bg={profile.avatarBg} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-medium">
                            {profile.username}
                          </span>
                          <span className="flex items-center gap-1.5 text-sm text-muted">
                            <span
                              aria-hidden="true"
                              className={`inline-block h-2 w-2 rounded-full ${status.dot}`}
                            />
                            {status.label}
                          </span>
                        </span>
                        <Icon name="chat" size={18} className="shrink-0 text-muted" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      {tab === "requests" && (
        <div className="space-y-2">
          {incoming.length === 0 && outgoing.length === 0 && (
            <div className="border border-dashed border-line px-4 py-8 text-center">
              <p className="text-[15px] font-medium">İstek yok.</p>
            </div>
          )}
          {incoming.map((request) => {
            const otherId = request.users.find((id) => id !== user.uid);
            const profile = otherId ? db.users[otherId]?.profile : null;
            if (!profile) return null;
            return (
              <div
                key={request.id}
                className="flex items-center gap-3 border border-line border-l-4 border-l-primary p-2.5"
              >
                <Avatar emoji={profile.avatarEmoji} bg={profile.avatarBg} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-medium">{profile.username}</p>
                  <p className="text-sm text-muted">Arkadaşlık isteği</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      acceptFriendRequest(request.id);
                      pushToast({ title: "İstek kabul edildi" });
                    } catch (err) {
                      setError(toTurkishError(err));
                    }
                  }}
                  className="btn-primary shrink-0 px-3 text-sm"
                >
                  Kabul et
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      rejectFriendRequest(request.id);
                    } catch (err) {
                      setError(toTurkishError(err));
                    }
                  }}
                  className="btn-ghost shrink-0 px-2.5 text-sm"
                >
                  Ret
                </button>
              </div>
            );
          })}
          {outgoing.map((request) => {
            const otherId = request.users.find((id) => id !== user.uid);
            const profile = otherId ? db.users[otherId]?.profile : null;
            if (!profile) return null;
            return (
              <div
                key={request.id}
                className="flex items-center gap-3 border border-line p-2.5 text-[15px] text-muted"
              >
                <Avatar emoji={profile.avatarEmoji} bg={profile.avatarBg} size="sm" />
                <span className="flex-1 truncate font-medium text-ink">{profile.username}</span>
                <span className="font-mono text-xs">Yanıt bekleniyor</span>
              </div>
            );
          })}
        </div>
      )}

      {tab === "group" && (
        <form onSubmit={handleCreateGroup} className="space-y-4">
          <div>
            <label htmlFor="group-name" className="label mb-1.5 block">
              Grup adı
            </label>
            <input
              id="group-name"
              className="field"
              placeholder="Örn. 10-B Sınıfı"
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
              maxLength={GROUP_NAME_MAX_LENGTH}
            />
          </div>
          <div>
            <p className="t-meta mb-1.5">Üyeler</p>
            <div className="max-h-52 overflow-y-auto border border-line">
              {friends.length === 0 && (
                <p className="px-3 py-4 text-sm text-muted">Önce arkadaş ekleyin.</p>
              )}
              {friends.map((uid) => {
                const profile = db.users[uid]?.profile;
                if (!profile) return null;
                const checked = selected.includes(uid);
                return (
                  <label
                    key={uid}
                    className="flex min-h-12 cursor-pointer items-center gap-3 border-b border-line px-2.5 py-2 last:border-b-0 hover:bg-surface2"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelected((current) =>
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
            </div>
          </div>
          <button type="submit" className="btn-primary w-full" disabled={!groupName.trim()}>
            <Icon name="users" size={18} />
            Grubu oluştur
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-3 border-l-4 border-danger bg-surface2 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
    </Modal>
  );
}
