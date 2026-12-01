/**
 * Chat — şifreli 1-1 mesajlaşma ekranı (/chat/:convId).
 *
 * Açılış:
 *  - conv dokümanı okunur → karşı uid = members.find(m => m !== myUid)
 *  - users/{otherUid}'dan public keyler çekilir
 *  - myRole = (members[0] === myUid) ? 'client' : 'server' (KRİTİK ROL KURALI)
 *  - deriveConversationKeys → Zustand'a convId ile cache'lenir (bellek, disk değil)
 *
 * Güvenlik numarası (öneri #1): iki tarafın X25519 public key'lerinden üretilen
 * fingerprint; iki tarafta DA birebir aynıdır — karşılaştırma MITM'i önler.
 *
 * Gönderme: optimistic baloncuk ('sending') → encryptMessage(txKey) →
 *           signMessage(nonce||ct) → addDoc → 'sent' → lastTs updateDoc.
 *           BOYUT SINIRI (öneri #2): düz metin en fazla MAX_MESSAGE_LEN karakter.
 * Alma:     onSnapshot(orderBy ts desc, limit değişken) → reverse → ts null atla →
 *           verifyMessage(nonce||ct, sig, gönderenEd25519Pub) → decryptMessage.
 * Sayfalama (öneri #11): "Daha fazla yükle" limit'i 50 artırır.
 * Tepkiler (öneri #10): msg.reactions.{emoji}.{uid} alanı kurallarca korunur.
 * Yazıyor… (öneri #9): conv.typing.{uid} = serverTimestamp; 5 sn geçerlilik.
 * Silme:    conv dokümanı kaybolursa (karşı taraf sildi) → local temizle →
 *           "Sohbet silindi" bildirimi → ChatList'e dön.
 *
 * Local geçmiş: localStore'dan çözülüp Firestore son N mesajla birleştirilir;
 * dedup anahtarı: `${from}_${ts}_${ct}`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ActionIcon,
  Avatar,
  Box,
  Button,
  Center,
  CopyButton,
  Group,
  Modal,
  Paper,
  Skeleton,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft,
  IconCheck,
  IconCopy,
  IconFingerprint,
  IconSend,
  IconTrash,
} from '@tabler/icons-react';
import {
  addDoc,
  collection,
  deleteField,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  type QuerySnapshot,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import dayjs from 'dayjs';
import { db, getFirebaseErrorMessage } from '../firebase';
import { triggerWorkerPush } from '../push';
import { useStore, type UserProfile } from '../store';
import {
  base64ToBytes,
  bytesToBase64,
  concatBytes,
  conversationFingerprint,
  decryptMessage,
  deriveConversationKeys,
  encryptMessage,
  signMessage,
  verifyMessage,
  type ConversationKeys,
} from '../crypto';
import {
  deleteLocalConversation,
  loadLocalMessages,
  saveLocalMessage,
  type LocalMessage,
} from '../localStore';
import MessageBubble from '../components/MessageBubble';
import DeleteChatModal from '../components/DeleteChatModal';

/** conversations/{convId} dokümanının okunan şekli. */
interface ConversationDoc {
  members: string[];
  createdBy: string;
  lastTs?: Timestamp | null;
  typing?: Record<string, Timestamp>;
  /** Okundu bilgisi: uid → son okunan an (serverTimestamp). */
  lastRead?: Record<string, Timestamp>;
}

/** messages/{msgId} dokümanının okunan şekli. */
interface MessageDoc {
  ct: string;
  nonce: string;
  from: string;
  sig: string;
  ts: Timestamp | null;
  reactions?: Record<string, Record<string, true>>;
}

/** UI'da tutulan birleştirilmiş mesaj modeli. */
interface ChatMessage {
  id: string;
  from: string;
  /** Çözülen metin; null = çözülemedi. */
  text: string | null;
  /** serverTimestamp onaylıysa Date; optimistic'te null. */
  ts: Date | null;
  status: 'sending' | 'sent' | 'failed';
  /** Ed25519 imza doğrulandı mı? */
  verified: boolean;
  /** Dedup için ciphertext (base64). */
  ct: string;
  /** emoji → tepki veren uid listesi. */
  reactions: Record<string, string[]>;
}

/** Tek seferde gönderilebilecek maksimum düz metin uzunluğu (öneri #2). */
const MAX_MESSAGE_LEN = 4000;
/** İlk sayfada getirilen mesaj sayısı; "Daha fazla yükle" 50 artırır (öneri #11). */
const PAGE_SIZE = 50;
/** "yazıyor…" göstergesinin geçerlilik süresi (ms). */
const TYPING_TTL_MS = 5000;
/** typing alanının yazma throttle aralığı (ms). */
const TYPING_THROTTLE_MS = 3000;

/** Spec'teki dedup anahtarı: `${from}_${ts}_${ct}`. */
function dedupKey(from: string, tsMillis: number, ct: string): string {
  return `${from}_${tsMillis}_${ct}`;
}

export default function Chat() {
  const { convId = '' } = useParams<{ convId: string }>();
  const navigate = useNavigate();

  const user = useStore((s) => s.user);
  const keypair = useStore((s) => s.keypair);
  const cacheConversationKeys = useStore((s) => s.cacheConversationKeys);
  const dropConversationKeys = useStore((s) => s.dropConversationKeys);

  const [otherUid, setOtherUid] = useState<string | null>(null);
  const [otherProfile, setOtherProfile] = useState<UserProfile | null>(null);
  const [keys, setKeys] = useState<ConversationKeys | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [modalOpened, setModalOpened] = useState(false);
  const [limitCount, setLimitCount] = useState(PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [otherTypingAt, setOtherTypingAt] = useState<number | null>(null);
  /** Karşı tarafın son okuma anı (ms) — okundu tıkları için. */
  const [otherReadAt, setOtherReadAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [fpModalOpened, setFpModalOpened] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const lastTypingSentRef = useRef(0);
  const lastReadSentRef = useRef(0);
  /** Gizli sekmede bildirimini gösterdiğimiz mesaj id'leri. */
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const myUid = user?.uid ?? '';

  const otherTyping =
    otherTypingAt !== null && nowTick - otherTypingAt < TYPING_TTL_MS;

  /** Karşı taraf sohbeti sildi: local temizle + bildirim + ChatList. */
  const handleGone = useCallback(async (): Promise<void> => {
    try {
      await deleteLocalConversation(convId);
    } catch (err) {
      console.error('Local sohbet silinemedi:', err);
    }
    dropConversationKeys(convId);
    notifications.show({
      color: 'orange',
      title: 'Sohbet silindi',
      message: 'Bu sohbet karşı taraf tarafından silindi.',
    });
    navigate('/', { replace: true });
  }, [convId, dropConversationKeys, navigate]);

  /* ---------- Açılış: conv dokümanı + profil + anahtar türetme ---------- */
  useEffect(() => {
    if (!myUid || !keypair || !convId) return;
    let cancelled = false;
    let unsubConv: Unsubscribe | undefined;

    const convRef = doc(db, 'conversations', convId);

    // Conv dinleyicisi: silinme algısı + yazıyor… işareti (öneri #9).
    unsubConv = onSnapshot(
      convRef,
      (snap) => {
        if (cancelled) return;
        if (!snap.exists()) {
          void handleGone();
          return;
        }
        const data = snap.data() as ConversationDoc;
        const other = data.members.find((m) => m !== myUid);
        const ts = other ? data.typing?.[other] : undefined;
        setOtherTypingAt(ts ? ts.toMillis() : null);
        const readTs = other ? data.lastRead?.[other] : undefined;
        setOtherReadAt(readTs ? readTs.toMillis() : null);
      },
      (err) => {
        console.error('Conv dinleyici hatası:', err);
        if (!cancelled) void handleGone();
      }
    );

    (async () => {
      try {
        const convSnap = await getDoc(convRef);
        if (!convSnap.exists()) {
          if (!cancelled) void handleGone();
          return;
        }
        const convData = convSnap.data() as ConversationDoc;
        const other = convData.members.find((m) => m !== myUid);
        if (!other) throw new Error('Sohbet üyeleri geçersiz.');

        const otherSnap = await getDoc(doc(db, 'users', other));
        if (!otherSnap.exists()) {
          throw new Error('Karşı taraf profili bulunamadı.');
        }
        const profile = otherSnap.data() as UserProfile;
        if (cancelled) return;
        setOtherUid(other);
        setOtherProfile(profile);

        // Anahtarları cache'ten al; yoksa ROL KURALI ile türet.
        const cached = useStore.getState().conversationKeys[convId];
        let convKeys = cached;
        if (!convKeys) {
          const myRole = convData.members[0] === myUid ? 'client' : 'server';
          convKeys = await deriveConversationKeys(
            keypair.x25519,
            base64ToBytes(profile.publicKeyX25519),
            myRole
          );
          cacheConversationKeys(convId, convKeys);
        }
        if (cancelled) return;
        setKeys(convKeys);
        setLoading(false);
      } catch (err) {
        console.error('Sohbet açılamadı:', err);
        if (cancelled) return;
        notifications.show({
          color: 'red',
          title: 'Hata',
          message: getFirebaseErrorMessage(err),
        });
        navigate('/', { replace: true });
      }
    })();

    // Çıkışta kendi yazıyor işaretini kaldır (best-effort).
    return () => {
      cancelled = true;
      unsubConv?.();
      updateDoc(convRef, { [`typing.${myUid}`]: deleteField() }).catch(
        () => undefined
      );
    };
  }, [myUid, keypair, convId, cacheConversationKeys, handleGone, navigate]);

  /* ---------- "yazıyor…" süresinin dolmasını izleyen tik ---------- */
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 2000);
    return () => window.clearInterval(id);
  }, []);

  /* ---------- Güvenlik numarası (öneri #1) ---------- */
  useEffect(() => {
    if (!keypair || !otherProfile) return;
    let active = true;
    conversationFingerprint(
      keypair.x25519.publicKey,
      base64ToBytes(otherProfile.publicKeyX25519)
    )
      .then((fp) => {
        if (active) setFingerprint(fp);
      })
      .catch((err: unknown) =>
        console.error('Güvenlik numarası üretilemedi:', err)
      );
    return () => {
      active = false;
    };
  }, [keypair, otherProfile]);

  /* ---------- Mesajlar: onSnapshot + verify + decrypt + local birleştirme ---------- */
  useEffect(() => {
    if (!keys || !keypair || !otherProfile || !otherUid || !convId || !myUid) {
      return;
    }

    const convRef = doc(db, 'conversations', convId);
    const senderPubKeys: Record<string, Uint8Array> = {
      [myUid]: keypair.ed25519.publicKey,
      [otherUid]: base64ToBytes(otherProfile.publicKeyEd25519),
    };

    const otherName = otherProfile.displayName;
    const processSnapshot = async (snap: QuerySnapshot): Promise<void> => {
      if (!keys) return;
      setHasMore(snap.size >= limitCount);

      // Local geçmişi önce oku (saveLocalMessage'da mükerrer yazmayı engellemek için).
      let localMessages: LocalMessage[] = [];
      try {
        localMessages = await loadLocalMessages(keypair, convId);
      } catch (err) {
        console.error('Local geçmiş okunamadı:', err);
      }
      const localIds = new Set(localMessages.map((m) => m.msgId));

      // ts null (pending) olanları atla, kronolojik sıraya çevir.
      const docs = snap.docs
        .filter((d) => d.get('ts') != null)
        .slice()
        .reverse();

      const parsed: ChatMessage[] = [];
      for (const d of docs) {
        const data = d.data() as MessageDoc;
        if (!data.ts) continue;
        const ts = data.ts.toDate();
        const tsMillis = ts.getTime();
        const nonceBytes = base64ToBytes(data.nonce);
        const ctBytes = base64ToBytes(data.ct);

        // İmza doğrulama decrypt'ten ÖNCE yapılır (veri: nonce || ct).
        const senderPub = senderPubKeys[data.from];
        const verified = senderPub
          ? verifyMessage(
              concatBytes(nonceBytes, ctBytes),
              base64ToBytes(data.sig),
              senderPub
            )
          : false;

        // KENDİ mesajım → txKey; karşı tarafın → rxKey.
        const decryptKey = data.from === myUid ? keys.txKey : keys.rxKey;
        const text = await decryptMessage(data.ct, data.nonce, decryptKey);

        const reactionsRaw = data.reactions ?? {};
        const reactions: Record<string, string[]> = {};
        for (const [emoji, uidMap] of Object.entries(reactionsRaw)) {
          const uids = Object.keys(uidMap ?? {});
          if (uids.length > 0) reactions[emoji] = uids;
        }

        parsed.push({
          id: d.id,
          from: data.from,
          text,
          ts,
          status: 'sent',
          verified,
          ct: data.ct,
          reactions,
        });

        // Onaylı her mesaj local'a da şifreli yazılır (mükerrer yazım yok).
        if (!localIds.has(d.id)) {
          try {
            await saveLocalMessage(
              keypair,
              convId,
              d.id,
              data.from,
              tsMillis,
              text ?? '',
              data.ct
            );
          } catch (err) {
            console.error('Local kayıt yazılamadı:', err);
          }
        }
      }

      // OKUNDU BİLGİSİ: karşıdan yeni mesaj geldiyse benim lastRead'ımı ilerlet
      // (throttle: en fazla 5 sn'de bir yaz). Kurallarca yalnızca kendi anahtarım
      // yazılabilir; 'read' tıkları karşı tarafın lastRead'ına bakar.
      const lastIncoming = parsed
        .filter((m) => m.from === otherUid && m.ts)
        .reduce<number>(
          (acc, m) => Math.max(acc, m.ts?.getTime() ?? 0),
          0
        );
      const nowMs = Date.now();
      if (lastIncoming > lastReadSentRef.current && nowMs - lastReadSentRef.current > 5000) {
        lastReadSentRef.current = nowMs;
        updateDoc(convRef, {
          [`lastRead.${myUid}`]: serverTimestamp(),
        }).catch(() => undefined);
      }

      // ANLIK BİLDİRİM: sekme gizliyken gelen yeni mesajlarda tarayıcı
      // bildirimi göster (içerik çözülmüş metin olabilir — cihazda kalır).
      try {
        if (
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted' &&
          document.hidden
        ) {
          for (const m of parsed) {
            if (
              m.from === otherUid &&
              m.ts &&
              Date.now() - m.ts.getTime() < 15000 &&
              !notifiedIdsRef.current.has(m.id)
            ) {
              notifiedIdsRef.current.add(m.id);
              const n = new Notification(otherName, {
                body: m.text ?? 'Yeni şifreli mesaj',
                tag: convId,
                icon: './icon.svg',
              });
              n.onclick = () => {
                window.focus();
                n.close();
              };
            }
          }
        }
      } catch {
        /* bildirim hatası sohbeti etkilemez */
      }

      // Local geçmişte olup Firestore'un mevcut sayfasında olmayan (eski) mesajlar.
      const serverKeys = new Set(
        parsed.map((m) => dedupKey(m.from, m.ts?.getTime() ?? 0, m.ct))
      );
      const localExtra: ChatMessage[] = localMessages
        .filter((l) => !serverKeys.has(dedupKey(l.from, l.tsMillis, l.ct)))
        .map((l) => ({
          id: l.msgId,
          from: l.from,
          text: l.plaintext,
          ts: new Date(l.tsMillis),
          status: 'sent' as const,
          verified: true,
          ct: l.ct,
          reactions: {},
        }));

      setMessages((prev) => {
        // Henüz onaylanmamış optimistic / başarısız mesajları koru;
        // ciphertext'leri snapshot'ta beliren optimistikleri düşür.
        const serverCts = new Set(parsed.map((p) => p.ct));
        const pending = prev.filter(
          (m) =>
            (m.status === 'sending' || m.status === 'failed') &&
            !serverCts.has(m.ct)
        );
        const merged = [...localExtra, ...parsed, ...pending];
        merged.sort(
          (a, b) =>
            (a.ts?.getTime() ?? Number.MAX_SAFE_INTEGER) -
            (b.ts?.getTime() ?? Number.MAX_SAFE_INTEGER)
        );
        return merged;
      });
    };

    const msgsRef = collection(db, 'conversations', convId, 'messages');
    const qb = query(msgsRef, orderBy('ts', 'desc'), limit(limitCount));
    const unsubscribe: Unsubscribe = onSnapshot(
      qb,
      (snap) => {
        void processSnapshot(snap);
      },
      (err) => {
        console.error('Mesaj dinleyici hatası:', err);
        if (err.code === 'permission-denied') {
          // Conv silinmiş → messages'a erişim yok → aynı davranış.
          void handleGone();
        } else {
          notifications.show({
            color: 'red',
            title: 'Hata',
            message: getFirebaseErrorMessage(err),
          });
        }
      }
    );
    return () => unsubscribe();
  }, [keys, keypair, otherProfile, otherUid, convId, myUid, handleGone, limitCount]);

  /* ---------- Yeni mesaj geldiğinde en alta kaydır ---------- */
  useEffect(() => {
    const el = viewportRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  /* ---------- Tepki aç/kapa (öneri #10) ---------- */
  const handleToggleReaction = async (
    msgId: string,
    emoji: string
  ): Promise<void> => {
    if (!myUid) return;
    const mine = messages
      .find((m) => m.id === msgId)
      ?.reactions[emoji]?.includes(myUid);
    try {
      await updateDoc(
        doc(db, 'conversations', convId, 'messages', msgId),
        mine
          ? { [`reactions.${emoji}.${myUid}`]: deleteField() }
          : { [`reactions.${emoji}.${myUid}`]: true }
      );
    } catch (err) {
      console.error('Tepki güncellenemedi:', err);
      notifications.show({
        color: 'red',
        title: 'Hata',
        message: getFirebaseErrorMessage(err),
      });
    }
  };

  /* ---------- Yazıyor… sinyali (öneri #9) ---------- */
  const handleInputChange = (value: string): void => {
    setInput(value);
    const now = Date.now();
    if (
      myUid &&
      convId &&
      now - lastTypingSentRef.current > TYPING_THROTTLE_MS
    ) {
      lastTypingSentRef.current = now;
      updateDoc(doc(db, 'conversations', convId), {
        [`typing.${myUid}`]: serverTimestamp(),
      }).catch(() => undefined);
    }
  };

  /* ---------- Gönderme ---------- */
  const handleSend = async (): Promise<void> => {
    const text = input.trim();
    if (!text || !keys || !keypair || !myUid) return;

    // BOYUT SINIRI (öneri #2): istemci tarafında erken reddetme.
    if (text.length > MAX_MESSAGE_LEN) {
      notifications.show({
        color: 'red',
        title: 'Mesaj çok uzun',
        message: `En fazla ${MAX_MESSAGE_LEN} karakter gönderebilirsin.`,
      });
      return;
    }
    setInput('');

    // Optimistic lokal baloncuk: durum 'sending', ts yok.
    const tempId = `tmp_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
    const optimistic: ChatMessage = {
      id: tempId,
      from: myUid,
      text,
      ts: null,
      status: 'sending',
      verified: true,
      ct: '', // şifreleme sonrası doldurulur
      reactions: {},
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const encrypted = await encryptMessage(text, keys.txKey);
      // İMZALANAN VERİ: nonce baytları || ct baytları.
      const signature = signMessage(
        concatBytes(
          base64ToBytes(encrypted.nonce),
          base64ToBytes(encrypted.ct)
        ),
        keypair.ed25519.privateKey
      );
      optimistic.ct = encrypted.ct;

      await addDoc(
        collection(db, 'conversations', convId, 'messages'),
        {
          ct: encrypted.ct,
          nonce: encrypted.nonce,
          from: myUid,
          sig: bytesToBase64(signature),
          ts: serverTimestamp(),
        }
      );

      // Snapshot onayı 'sent' durumunu getirecek: aynı ct'li optimistik baloncuk
      // snapshot işlenirken düşürülür ve yerine onaylı mesaj (ts server'dan) geçer.
      try {
        await updateDoc(doc(db, 'conversations', convId), {
          lastTs: serverTimestamp(),
          [`lastRead.${myUid}`]: serverTimestamp(),
        });
      } catch (err) {
        // lastTs güncellenemese mesaj kaybolmaz; yalnızca sıralama eski kalır.
        console.error('lastTs güncellenemedi:', err);
      }

      // Cloudflare Worker üzerinden arka plan Push bildirimi tetikle (düz metin GÖNDERİLMEZ)
      if (otherUid) {
        void triggerWorkerPush(convId, otherUid, myUid);
      }
    } catch (err) {
      console.error('Mesaj gönderilemedi:', err);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId ? { ...m, status: 'failed' } : m
        )
      );
      notifications.show({
        color: 'red',
        title: 'Hata',
        message: getFirebaseErrorMessage(err),
      });
    }
  };

  /* ---------- Render ---------- */
  const otherName = otherProfile?.displayName ?? '...';

  return (
    <Box
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
      }}
    >
      {/* ---------- Header ---------- */}
      <Group
        justify="space-between"
        p="sm"
        px="md"
        wrap="nowrap"
        style={{
          borderBottom: '1px solid var(--mantine-color-default-border)',
        }}
      >
        <Group gap="sm" wrap="nowrap">
          <Tooltip label="Sohbetlere dön">
            <ActionIcon
              variant="default"
              size="lg"
              onClick={() => navigate('/')}
              aria-label="Geri"
            >
              <IconArrowLeft size={16} />
            </ActionIcon>
          </Tooltip>
          <Avatar color="blue" radius="xl">
            {otherName.charAt(0).toLocaleUpperCase('tr-TR')}
          </Avatar>
          <Box>
            <Text fw={500}>{otherName}</Text>
            <Text size="xs" c="dimmed">
              {otherTyping ? 'yazıyor…' : '🔒 uçtan uca şifreli sohbet'}
            </Text>
          </Box>
        </Group>
        <Group gap="xs" wrap="nowrap">
          <Tooltip label="Güvenlik numarası">
            <ActionIcon
              variant="default"
              size="lg"
              onClick={() => setFpModalOpened(true)}
              aria-label="Güvenlik numarası"
            >
              <IconFingerprint size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Sohbeti sil">
            <ActionIcon
              variant="subtle"
              color="red"
              size="lg"
              onClick={() => setModalOpened(true)}
              aria-label="Sohbeti sil"
            >
              <IconTrash size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      {/* ---------- Mesaj alanı ---------- */}
      <Box
        ref={viewportRef}
        p="md"
        style={{
          flex: 1,
          overflowY: 'auto',
        }}
      >
        <Stack gap="sm" maw={720} mx="auto">
          {/* ---------- Sayfalama (öneri #11) ---------- */}
          {hasMore && !loading && (
            <Center>
              <Button
                variant="light"
                size="compact-sm"
                onClick={() => setLimitCount((l) => l + PAGE_SIZE)}
              >
                Daha fazla yükle
              </Button>
            </Center>
          )}

          {loading ? (
            <>
              <Skeleton height={44} radius="lg" />
              <Skeleton height={44} radius="lg" ml="auto" />
              <Skeleton height={44} radius="lg" />
            </>
          ) : messages.length === 0 ? (
            <Center mih="60%">
              <Paper withBorder radius="md" p="md">
                <Text size="sm" c="dimmed">
                  Henüz mesaj yok. İlk şifreli mesajı sen gönder.
                </Text>
              </Paper>
            </Center>
          ) : (
            messages.map((m) => (
              <MessageBubble
                key={m.id}
                msgId={m.id}
                text={m.text}
                time={m.ts ? dayjs(m.ts).format('HH:mm') : null}
                mine={m.from === myUid}
                status={m.status}
                read={
                  m.from === myUid &&
                  m.status === 'sent' &&
                  m.ts !== null &&
                  otherReadAt !== null &&
                  m.ts.getTime() <= otherReadAt
                }
                verified={m.verified}
                senderName={
                  m.from === myUid
                    ? 'Sen'
                    : (otherProfile?.displayName ?? 'Karşı taraf')
                }
                myUid={myUid}
                reactions={m.reactions}
                onToggleReaction={(msgId, emoji) =>
                  void handleToggleReaction(msgId, emoji)
                }
              />
            ))
          )}
        </Stack>
      </Box>

      {/* ---------- Giriş alanı ---------- */}
      <Group
        p="sm"
        px="md"
        gap="sm"
        wrap="nowrap"
        maw={720}
        w="100%"
        mx="auto"
        style={{
          borderTop: '1px solid var(--mantine-color-default-border)',
        }}
      >
        <TextInput
          flex={1}
          placeholder="Mesaj yaz..."
          value={input}
          onChange={(e) => handleInputChange(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          disabled={!keys || loading}
          maxLength={MAX_MESSAGE_LEN}
        />
        <ActionIcon
          variant="filled"
          size="lg"
          disabled={!keys || loading || input.trim().length === 0}
          onClick={() => void handleSend()}
          aria-label="Gönder"
        >
          <IconSend size={18} />
        </ActionIcon>
      </Group>

      {/* ---------- Silme modalı ---------- */}
      <DeleteChatModal
        opened={modalOpened}
        onClose={() => setModalOpened(false)}
        convId={convId}
      />

      {/* ---------- Güvenlik numarası modalı (öneri #1) ---------- */}
      <Modal
        opened={fpModalOpened}
        onClose={() => setFpModalOpened(false)}
        centered
        title="Güvenlik Numarası"
      >
        <Stack gap="md">
          <Text size="sm">
            Bu numara, senin ve <b>{otherName}</b>'in public key'lerinden
            üretilir ve iki tarafta <b>birebir aynı</b> olmalıdır. Farklı bir
            kanaldan (sesli arama, yüz yüze) karşılaştırın: eşleşiyorsa
            sohbetinize ara giren yok demektir.
          </Text>
          <Paper withBorder radius="md" p="md" bg="gray.0">
            <Text
              size="sm"
              ff="monospace"
              ta="center"
              style={{ wordBreak: 'break-all', lineHeight: 1.9 }}
            >
              {fingerprint ?? '…'}
            </Text>
          </Paper>
          <CopyButton value={fingerprint ?? ''}>
            {({ copied, copy }) => (
              <Button
                color={copied ? 'teal' : 'blue'}
                leftSection={
                  copied ? <IconCheck size={16} /> : <IconCopy size={16} />
                }
                onClick={copy}
                disabled={!fingerprint}
              >
                {copied ? 'Kopyalandı' : 'Numarayı kopyala'}
              </Button>
            )}
          </CopyButton>
        </Stack>
      </Modal>
    </Box>
  );
}
