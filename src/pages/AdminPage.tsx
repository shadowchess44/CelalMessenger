import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useDb } from "../hooks/useDb";
import { useAuthStore } from "../store/authStore";
import { useUiStore } from "../store/uiStore";
import { claimAdmin } from "../lib/auth";
import { getProfile, hasAdmin } from "../lib/db";
import {
  addAuditLog,
  computeStats,
  decryptChatWithSchoolKey,
  decryptMessagesWithSchoolKey,
  getSchoolSessionKey,
  listAuditLogs,
  listReports,
  saveSchoolPublicKey,
  setReportStatus,
  setSchoolSessionKey,
} from "../lib/admin";
import { createSchoolKey, downloadSchoolKey, openSchoolKeyFile, schoolKeyFileName } from "../crypto/school";
import { toTurkishError } from "../lib/errors";
import { fullDateLabel, timeLabel } from "../lib/format";
import { adminSetupAvailable } from "../lib/security";
import { cloudEnabled } from "../lib/cloud/config";
import { claimAdminRemote, fetchAdminEscrow, fetchAdminKeyPassword, fetchAdminMessages } from "../lib/cloud/api";
import { Icon } from "../components/ui/Icon";
import type { DecryptedMessage } from "../types";

const recentViewChat = new Map<string, number>();

type Tab = "genel" | "mesajlar" | "raporlar" | "kayitlar" | "anahtar";

const TABS: { id: Tab; label: string }[] = [
  { id: "genel", label: "Genel" },
  { id: "mesajlar", label: "Mesajlar" },
  { id: "raporlar", label: "Raporlar" },
  { id: "kayitlar", label: "Kayıtlar" },
  { id: "anahtar", label: "Anahtar" },
];

export default function AdminPage() {
  const db = useDb();
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const [tab, setTab] = useState<Tab>("genel");
  const [error, setError] = useState<string | null>(null);
  const [auditPage, setAuditPage] = useState(0);

  if (!user) return null;
  if (user.role !== "admin") {
    if (!hasAdmin()) return <ClaimAdmin />;
    return (
      <div className="flex min-h-full items-center justify-center bg-canvas px-4 py-12">
        <div className="w-full max-w-sm text-center">
          <span className="mx-auto flex h-11 w-11 items-center justify-center border border-line bg-surface2 text-muted">
            <Icon name="shield" />
          </span>
          <h1 className="t-title mt-4">Yetkiniz yok</h1>
          <p className="mt-1.5 text-[15px] text-muted">
            Yönetici hesabı atanmış. Bu sayfa yalnızca yönetici içindir.
          </p>
          <Link to="/" className="btn-outline mt-5">
            Sohbetlere dön
          </Link>
        </div>
      </div>
    );
  }

  const stats = computeStats();
  const reports = listReports();
  const audits = listAuditLogs();
  const chatList = Object.values(db.chats).sort((a, b) => (a.lastMessageAt < b.lastMessageAt ? 1 : -1));

  function safe(action: () => void) {
    try {
      setError(null);
      action();
    } catch (err) {
      setError(toTurkishError(err));
    }
  }

  return (
    <div className="min-h-full bg-canvas px-4 py-6 md:px-8">
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="t-meta text-danger">Yönetim</p>
            <h1 className="t-display mt-1">Okul paneli</h1>
          </div>
          <div className="flex items-center gap-2">
            <span className="stamp">@{user.username}</span>
            <Link to="/" className="btn-outline px-3.5 text-sm">
              Siteye dön
            </Link>
          </div>
        </div>

        <div className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={[
                "min-h-11 shrink-0 border-b-2 px-3 text-sm font-medium transition-colors",
                tab === item.id
                  ? "border-primary text-ink"
                  : "border-transparent text-muted hover:text-ink",
              ].join(" ")}
            >
              {item.label}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="mb-3 border-l-4 border-danger bg-surface px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        {tab === "genel" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                { label: "Kullanıcı", value: stats.totalUsers },
                { label: "Bugün aktif", value: stats.activeToday },
                { label: "Toplam mesaj", value: stats.totalMessages },
                { label: "Bugün mesaj", value: stats.messagesToday },
              ].map((item) => (
                <div key={item.label} className="card p-4">
                  <p className="t-meta">{item.label}</p>
                  <p className="mt-1 font-display text-3xl font-semibold tabular-nums">{item.value}</p>
                </div>
              ))}
            </div>

            <div className="card p-4">
              <p className="section-title">Son 7 gün</p>
              <div className="mt-4 flex h-36 items-end gap-2">
                {stats.daily.map((day) => {
                  const max = Math.max(...stats.daily.map((d) => d.count), 1);
                  return (
                    <div key={day.date} className="flex flex-1 flex-col items-center gap-1">
                      <div className="flex h-28 w-full items-end border-b border-line/60">
                        <div
                          className="w-full rounded-t bg-primary/80"
                          style={{
                            height: day.count === 0 ? 0 : `${Math.max((day.count / max) * 100, 4)}%`,
                          }}
                          title={`${day.count} mesaj`}
                        />
                      </div>
                      <span className="font-mono text-xs text-muted">{day.label}</span>
                      <span className="font-mono text-xs font-medium tabular-nums">{day.count}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card p-4">
              <p className="section-title">En aktif sohbetler</p>
              <div className="mt-3 space-y-1.5 text-sm">
                {stats.topChats.length === 0 && <p className="text-muted">Veri yok.</p>}
                {stats.topChats.map((item) => (
                  <div key={item.chatId} className="flex justify-between gap-3">
                    <span className="truncate font-mono text-[13px] text-muted">{item.chatId}</span>
                    <span className="shrink-0 font-mono text-[13px] tabular-nums">{item.count} mesaj</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "mesajlar" && <MessagesViewer chatList={chatList} onError={setError} />}

        {tab === "raporlar" && (
          <div className="space-y-2">
            {reports.length === 0 && (
              <p className="card px-4 py-8 text-center text-sm text-muted">Rapor yok.</p>
            )}
            {reports.map((report) => (
              <div key={report.id} className="card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[15px] font-medium">{report.reason}</p>
                  <span className="stamp">
                    {report.status === "open"
                      ? "Açık"
                      : report.status === "reviewed"
                        ? "İncelendi"
                        : "Kapalı"}
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted">
                  @{getProfile(report.reporterUid)?.username ?? "?"} · {fullDateLabel(report.createdAt)}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(
                    [
                      ["open", "Açık"],
                      ["reviewed", "İncelendi"],
                      ["closed", "Kapalı"],
                    ] as const
                  ).map(([status, label]) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => safe(() => setReportStatus(report.id, status))}
                      aria-pressed={report.status === status}
                      className={[
                        "min-h-11 border px-3 text-sm transition-colors",
                        report.status === status
                          ? "border-primary bg-primary/10 font-semibold text-primary"
                          : "border-line bg-surface text-muted hover:text-ink",
                      ].join(" ")}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "kayitlar" && (
          <div className="space-y-3">
            <div className="card divide-y divide-line">
              {audits.length === 0 && (
                <p className="px-4 py-8 text-center text-sm text-muted">Kayıt yok.</p>
              )}
              {audits.slice(auditPage * 50, auditPage * 50 + 50).map((log) => (
                <div key={log.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <span className="font-mono">{log.action}</span>
                  <span className="truncate text-muted">{log.targetId ?? "-"}</span>
                  <span className="shrink-0 text-muted">{fullDateLabel(log.timestamp)}</span>
                </div>
              ))}
            </div>
            {audits.length > 50 && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  className="btn-outline px-3 text-sm"
                  disabled={auditPage === 0}
                  onClick={() => setAuditPage((p) => Math.max(0, p - 1))}
                >
                  Önceki
                </button>
                <span className="text-sm text-muted">
                  {auditPage + 1} / {Math.ceil(audits.length / 50)}
                </span>
                <button
                  type="button"
                  className="btn-outline px-3 text-sm"
                  disabled={auditPage >= Math.ceil(audits.length / 50) - 1}
                  onClick={() => setAuditPage((p) => p + 1)}
                >
                  Sonraki
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "anahtar" && <SchoolKeyPanel />}
      </div>
    </div>
  );
}

function ClaimAdmin() {
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const pushToast = useUiStore((state) => state.push);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const available = adminSetupAvailable();

  if (!user) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (cloudEnabled) await claimAdminRemote(password, code);
      const profile = await claimAdmin(user!.uid, password, code);
      setUser(profile);
      pushToast({ title: "Yönetici yetkisi verildi" });
    } catch (err) {
      setError(toTurkishError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-canvas px-4 py-12">
      <form onSubmit={submit} className="w-full max-w-sm">
        <span className="flex h-11 w-11 items-center justify-center border border-line bg-surface2 text-danger">
          <Icon name="shield" />
        </span>
        <h1 className="t-title mt-4">Yönetici kurulumu</h1>
        <p className="mt-1.5 text-[15px] text-muted">
          Bu hesabı okul yöneticisi yapın. İşlem için hesabınızın şifresi ve site kurulum kodu gerekir.
        </p>

        {!available && (
          <p className="mt-4 border-l-4 border-danger bg-surface px-3 py-2 text-sm text-danger">
            Kurulum kodu tanımlı değil. Site ayarlarına VITE_ADMIN_SETUP_CODE ekleyin.
          </p>
        )}

        <label htmlFor="admin-password" className="label mb-1.5 mt-4 block">
          Hesap şifreniz
        </label>
        <input
          id="admin-password"
          type="password"
          autoComplete="current-password"
          className="field"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />

        <label htmlFor="admin-code" className="label mb-1.5 mt-3 block">
          Kurulum kodu
        </label>
        <input
          id="admin-code"
          type="password"
          autoComplete="off"
          className="field"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          required
        />

        {error && (
          <p role="alert" className="mt-3 border-l-4 border-danger bg-surface px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy || !available} className="btn-primary mt-4 w-full">
          {busy ? "Denetleniyor…" : "Yönetici yap"}
        </button>
        <Link to="/" className="btn-ghost mt-1 w-full text-sm">
          Vazgeç
        </Link>
      </form>
    </div>
  );
}

function MessagesViewer({
  chatList,
  onError,
}: {
  chatList: { id: string; type: "direct" | "group"; name: string | null; members: string[] }[];
  onError: (message: string | null) => void;
}) {
  const db = useDb();
  const user = useAuthStore((state) => state.user);
  const [privateKey, setPrivateKeyState] = useState<CryptoKey | null>(() => getSchoolSessionKey());
  const [password, setPassword] = useState("");
  const [fileText, setFileText] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [activeChat, setActiveChat] = useState<string | null>(null);
  const [messages, setMessages] = useState<DecryptedMessage[]>([]);
  const [senders, setSenders] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoTried, setAutoTried] = useState(false);

  useEffect(() => {
    if (!cloudEnabled || autoTried || privateKey) return;
    setAutoTried(true);
    void (async () => {
      setBusy(true);
      try {
        let source = fileText;
        const remote = await fetchAdminEscrow();
        if (remote.escrow) source = remote.escrow;
        if (!source) return;
        const unlockPassword = await fetchAdminKeyPassword();
        const opened = await openSchoolKeyFile(source, unlockPassword);
        setPrivateKeyState(opened.privateKey);
        setSchoolSessionKey(opened.privateKey);
        onError(null);
        if (user) addAuditLog(user.uid, "unlock", null);
      } catch {
      } finally {
        setBusy(false);
      }
    })();
  }, [autoTried, privateKey, fileText, user]);

  async function unlock(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      let source = fileText;
      if (cloudEnabled && !source) {
        const remote = await fetchAdminEscrow();
        if (remote.escrow) source = remote.escrow;
      }
      if (!source) {
        onError(cloudEnabled ? "Sunucuda yönetim anahtarı yedeği yok. Anahtar dosyasını seçin." : "Anahtar dosyasını seçin.");
        return;
      }
      let unlockPassword = password;
      if (cloudEnabled && !unlockPassword.trim()) {
        try {
          unlockPassword = await fetchAdminKeyPassword();
        } catch {
          onError("Yönetim anahtarı parolası alınamadı.");
          return;
        }
      }
      const opened = await openSchoolKeyFile(source, unlockPassword);
      setPrivateKeyState(opened.privateKey);
      setSchoolSessionKey(opened.privateKey);
      setPassword("");
      onError(null);
      if (user) addAuditLog(user.uid, "unlock", null);
    } catch (err) {
      onError(toTurkishError(err));
    } finally {
      setBusy(false);
    }
  }

  async function openChat(chatId: string) {
    if (!privateKey || !user) return;
    try {
      let result: DecryptedMessage[];
      if (cloudEnabled) {
        try {
          const remote = await fetchAdminMessages(chatId);
          setSenders(remote.senders);
          result = await decryptMessagesWithSchoolKey(remote.messages, privateKey);
        } catch {
          result = await decryptChatWithSchoolKey(chatId, privateKey);
        }
      } else {
        result = await decryptChatWithSchoolKey(chatId, privateKey);
      }
      setMessages(result);
      setActiveChat(chatId);
      // Tekrarlayan view_chat kayıtlarını azalt: aynı sohbet 5 dk içinde bir kez.
      if (!recentViewChat.has(chatId) || Date.now() - (recentViewChat.get(chatId) ?? 0) > 5 * 60 * 1000) {
        recentViewChat.set(chatId, Date.now());
        addAuditLog(user.uid, "view_chat", chatId);
      }
      onError(null);
    } catch (err) {
      onError(toTurkishError(err));
    }
  }

  const senderName = (uid: string) => senders[uid] ?? getProfile(uid)?.username ?? uid;
  const query = search.trim().toLowerCase();
  const visible = query
    ? messages.filter(
        (message) =>
          (message.text ?? "").toLowerCase().includes(query) ||
          senderName(message.senderUid).toLowerCase().includes(query),
      )
    : messages;

  if (!privateKey) {
    return (
      <form onSubmit={unlock} className="card p-4">
        <h2 className="section-title">Yönetim anahtarı</h2>
        <p className="mt-1.5 text-sm text-muted">
          {cloudEnabled
            ? "Bulut modunda parola sunucudan alınır; doğrudan kilidi açabilirsiniz."
            : "Anahtar dosyasını ve yönetim parolasını girin."}
        </p>
        <label htmlFor="admin-key-password" className="label mb-1.5 mt-4 block">
          Yönetim parolası
        </label>
        <input
          id="admin-key-password"
          type="password"
          className="field"
          autoComplete="off"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required={!cloudEnabled}
        />
        <label htmlFor="admin-key-file" className="label mb-1.5 mt-3 block">
          Anahtar dosyası (yedek, isteğe bağlı)
        </label>
        <input
          id="admin-key-file"
          type="file"
          accept=".enc,.json,application/json"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setFileName(file.name);
            setFileText(await file.text());
          }}
          className="block w-full text-sm text-muted file:mr-3 file:min-h-11 file:cursor-pointer file:border file:border-line file:bg-surface2 file:px-3 file:text-sm file:font-medium file:text-ink"
        />
        {fileName && <p className="mt-1 text-sm text-muted">{fileName}</p>}
        <button type="submit" disabled={busy} className="btn-primary mt-3 w-full">
          {busy ? "Açılıyor…" : "Kilidi aç"}
        </button>
      </form>
    );
  }

  return (
    <div className="grid gap-3 md:grid-cols-[240px_1fr]">
      <div className="card max-h-[60vh] overflow-y-auto">
        {chatList.length === 0 && <p className="px-3 py-4 text-sm text-muted">Sohbet yok.</p>}
        {chatList.map((chat) => (
          <button
            key={chat.id}
            type="button"
            onClick={() => void openChat(chat.id)}
            className={[
              "block min-h-11 w-full border-b border-line px-3 py-2 text-left text-sm transition-colors last:border-b-0",
              activeChat === chat.id
                ? "border-l-4 border-l-primary bg-surface2 font-medium text-ink"
                : "text-muted hover:bg-surface2",
            ].join(" ")}
          >
            <span className="block truncate">
              {chat.type === "group"
                ? (chat.name ?? "Grup")
                : chat.members
                    .map((id) => db.users[id]?.profile.username ?? "?")
                    .join(" ↔ ")}
            </span>
            <span className="block truncate font-mono text-xs text-muted">
              {db.messages[chat.id]?.length ?? 0} mesaj
            </span>
          </button>
        ))}
      </div>
      <div className="card p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <label htmlFor="admin-message-search" className="sr-only">
            Mesajlarda ara
          </label>
          <input
            id="admin-message-search"
            className="field min-w-0 flex-1"
            placeholder="Mesajlarda ara"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {!activeChat && <p className="text-sm text-muted">Bir sohbet seçin.</p>}
        {activeChat && messages.length === 0 && (
          <p className="text-sm text-muted">Henüz mesaj yok.</p>
        )}
        {activeChat && messages.length > 0 && visible.length === 0 && (
          <p className="text-sm text-muted">Sonuç yok.</p>
        )}
        <div className="max-h-[55vh] space-y-2 overflow-y-auto">
          {visible.map((message) => (
            <div key={message.id} className="border border-line bg-surface2 px-3 py-2 text-[15px]">
              <div className="flex flex-wrap justify-between gap-2 font-mono text-xs text-muted">
                <span>@{senderName(message.senderUid)}</span>
                <span>
                  {fullDateLabel(message.timestamp)} · {timeLabel(message.timestamp)}
                </span>
              </div>
              <p className="mt-1 break-words">
                {message.deleted ? "Bu mesaj silindi" : message.failed ? "Çözülemedi" : message.text}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SchoolKeyPanel() {
  const db = useDb();
  const pushToast = useUiStore((state) => state.push);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const createdAt = useMemo(() => db.schoolKeyCreatedAt, [db.schoolKeyCreatedAt]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 16) {
      setError("Parola en az 16 karakter olmalı.");
      return;
    }
    if (password !== confirm) {
      setError("Parolalar eşleşmiyor.");
      return;
    }
    setBusy(true);
    try {
      const { publicKey, file } = await createSchoolKey(password);
      saveSchoolPublicKey(publicKey, JSON.stringify(file));
      downloadSchoolKey(file, schoolKeyFileName(new Date()));
      setPassword("");
      setConfirm("");
      pushToast({ title: "Yönetim anahtarı oluşturuldu", message: "Anahtar kaydedildi." });
    } catch (err) {
      setError(toTurkishError(err));
    } finally {
      setBusy(false);
    }
  }

  if (db.schoolPublicKey) {
    return (
      <div className="card p-4">
        <h2 className="section-title">Yönetim anahtarı etkin</h2>
        <p className="mt-1.5 text-sm text-muted">Oluşturma: {createdAt ? fullDateLabel(createdAt) : "-"}</p>
        <p className="mt-3 border-l-4 border-line bg-surface2 p-3 text-sm text-muted">
          Yeni mesajlar bu anahtarla okunur. Yönetim parolasını ve yedek dosyayı güvenli yerde saklayın.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={create} className="card p-4">
      <h2 className="section-title">Yönetim anahtarını oluştur</h2>
      <p className="mt-1.5 text-sm text-muted">
        Yönetim parolasını girin ve anahtarı oluşturun.
      </p>
      <label htmlFor="school-key-password" className="label mb-1.5 mt-3 block">
        Yönetim parolası
      </label>
      <input
        id="school-key-password"
        type="password"
        className="field"
        autoComplete="new-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <label htmlFor="school-key-confirm" className="label mb-1.5 mt-3 block">
        Yönetim parolası tekrar
      </label>
      <input
        id="school-key-confirm"
        type="password"
        className="field"
        autoComplete="new-password"
        value={confirm}
        onChange={(event) => setConfirm(event.target.value)}
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className="btn-primary mt-3 w-full">
        {busy ? "Oluşturuluyor…" : "Anahtar oluştur"}
      </button>
    </form>
  );
}
