/**
 * ChatList — kişi arama + mevcut sohbetler.
 *
 * - Arama: users koleksiyonunda displayNameLower üzerinde aralık sorgusu
 *   (where >=, where <= '\uf8ff', orderBy, limit 10). Kendini hariç tutar.
 * - "Sohbet başlat": ÖNCE mevcut sohbetler içinde karşı üye kontrol edilir
 *   (mükerrer sohbet YASAK); yoksa conversations/{randomId} oluşturulur —
 *   members: [ben, hedef] (ben members[0] = client rolü!).
 * - Mevcut sohbetler: where('members','array-contains', myUid); sıralama
 *   CLIENT-SIDE lastTs'e göre azalan (composite index istemez).
 * - Sohbet başına "Sohbeti sil" → DeleteChatModal.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ActionIcon,
  Avatar,
  Box,
  Button,
  Group,
  Paper,
  Popover,
  Skeleton,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconLogout,
  IconMessagePlus,
  IconLeaf,
  IconMoon,
  IconSearch,
  IconSettings,
  IconSun,
  IconDeviceDesktop,
  IconTrash,
} from '@tabler/icons-react';
import { signOut } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import dayjs from 'dayjs';
import { auth, db, getFirebaseErrorMessage } from '../firebase';
import { useStore, type UserProfile } from '../store';
import DeleteChatModal from '../components/DeleteChatModal';
import { PALETTES, type PaletteKey } from '../theme';
import SettingsModal from '../components/SettingsModal';

interface ConvSummary {
  id: string;
  members: string[];
  createdBy: string;
  lastTs: Timestamp | null;
}

interface SearchHit {
  uid: string;
  profile: UserProfile;
}

/** Görünen adın ilk harfinden Avatar baş harfi. */
function initialOf(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 0
    ? trimmed.charAt(0).toLocaleUpperCase('tr-TR')
    : '?';
}

export default function ChatList() {
  const navigate = useNavigate();
  const user = useStore((s) => s.user);
  const palette = useStore((s) => s.palette);
  const setPalette = useStore((s) => s.setPalette);
  const [paletteMenuOpen, setPaletteMenuOpen] = useState(false);

  const PALETTE_ICONS: Record<PaletteKey, typeof IconSun> = {
    auto: IconDeviceDesktop,
    dark: IconMoon,
    light: IconSun,
    nature: IconLeaf,
  };
  const PaletteIcon = PALETTE_ICONS[palette];

  const [myProfile, setMyProfile] = useState<UserProfile | null>(null);
  const [convs, setConvs] = useState<ConvSummary[]>([]);
  const [convsLoading, setConvsLoading] = useState(true);
  const [profiles, setProfiles] = useState<Record<string, UserProfile | null>>(
    {}
  );
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch] = useDebouncedValue(searchInput, 300);
  const [results, setResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [deleteConvId, setDeleteConvId] = useState<string | null>(null);
  const [settingsOpened, setSettingsOpened] = useState(false);

  const myUid = user?.uid ?? '';

  /* Kendi profilim (header'daki görünen ad + avatar için). */
  useEffect(() => {
    if (!myUid) return;
    let active = true;
    getDoc(doc(db, 'users', myUid))
      .then((snap) => {
        if (active && snap.exists()) {
          setMyProfile(snap.data() as UserProfile);
        }
      })
      .catch((err: unknown) => console.error('Profil alınamadı:', err));
    return () => {
      active = false;
    };
  }, [myUid]);

  /* Mevcut sohbetler: array-contains + client-side lastTs sıralaması. */
  useEffect(() => {
    if (!myUid) return;
    const qb = query(
      collection(db, 'conversations'),
      where('members', 'array-contains', myUid)
    );
    const unsubscribe: Unsubscribe = onSnapshot(
      qb,
      (snap) => {
        const list: ConvSummary[] = snap.docs.map((d) => {
          const data = d.data() as {
            members: string[];
            createdBy: string;
            lastTs: Timestamp | null;
          };
          return {
            id: d.id,
            members: data.members,
            createdBy: data.createdBy,
            lastTs: data.lastTs ?? null,
          };
        });
        // Sıralama CLIENT-SIDE (composite index istemez).
        list.sort(
          (a, b) => (b.lastTs?.toMillis() ?? 0) - (a.lastTs?.toMillis() ?? 0)
        );
        setConvs(list);
        setConvsLoading(false);
      },
      (err) => {
        console.error('Sohbetler dinlenemedi:', err);
        setConvsLoading(false);
        notifications.show({
          color: 'red',
          title: 'Hata',
          message: getFirebaseErrorMessage(err),
        });
      }
    );
    return () => unsubscribe();
  }, [myUid]);

  /* Karşı taraf profillerini (görünen ad / avatar) tek tek çek. */
  useEffect(() => {
    let active = true;
    for (const conv of convs) {
      const otherUid = conv.members.find((m) => m !== myUid);
      if (!otherUid || profiles[otherUid] !== undefined) continue;
      getDoc(doc(db, 'users', otherUid))
        .then((snap) => {
          if (!active) return;
          setProfiles((prev) => ({
            ...prev,
            [otherUid]: snap.exists() ? (snap.data() as UserProfile) : null,
          }));
        })
        .catch((err: unknown) => {
          console.error('Kullanıcı profili alınamadı:', err);
          if (active) {
            setProfiles((prev) => ({ ...prev, [otherUid]: null }));
          }
        });
    }
    return () => {
      active = false;
    };
  }, [convs, myUid, profiles]);

  /* Kişi arama: displayNameLower aralık sorgusu (debounce 300ms). */
  useEffect(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    const qb = query(
      collection(db, 'users'),
      where('displayNameLower', '>=', q),
      where('displayNameLower', '<=', q + '\uf8ff'),
      orderBy('displayNameLower'),
      limit(10)
    );
    getDocs(qb)
      .then((snap) => {
        if (!active) return;
        const hits: SearchHit[] = snap.docs
          .map((d) => ({ uid: d.id, profile: d.data() as UserProfile }))
          .filter((hit) => hit.uid !== myUid); // kendini hariç tut
        setResults(hits);
        setSearching(false);
      })
      .catch((err: unknown) => {
        console.error('Arama hatası:', err);
        if (active) {
          setResults([]);
          setSearching(false);
          notifications.show({
            color: 'red',
            title: 'Arama hatası',
            message: getFirebaseErrorMessage(err),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [debouncedSearch, myUid]);

  /**
   * "Sohbet başlat": mevcut sohbet varsa onu aç (mükerrer YASAK),
   * yoksa conversation oluştur: members = [ben, hedef] — ben members[0]!
   */
  const startChat = async (targetUid: string): Promise<void> => {
    setStarting(targetUid);
    try {
      const existing = convs.find((c) => c.members.includes(targetUid));
      if (existing) {
        navigate(`/chat/${existing.id}`);
        return;
      }
      const ref = await addDoc(collection(db, 'conversations'), {
        members: [myUid, targetUid],
        createdBy: myUid,
        createdAt: serverTimestamp(),
        lastTs: serverTimestamp(),
      });
      navigate(`/chat/${ref.id}`);
    } catch (err) {
      console.error('Sohbet başlatılamadı:', err);
      notifications.show({
        color: 'red',
        title: 'Hata',
        message: getFirebaseErrorMessage(err),
      });
    } finally {
      setStarting(null);
    }
  };

  const handleLogout = async (): Promise<void> => {
    try {
      await signOut(auth);
      // Store temizliği App.tsx'teki onAuthStateChanged içinde yapılır.
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Hata',
        message: getFirebaseErrorMessage(err),
      });
    }
  };

  const otherUidOf = (conv: ConvSummary): string | null =>
    conv.members.find((m) => m !== myUid) ?? null;

  return (
    <Box mih="100vh">
      {/* ---------- Header ---------- */}
      <Group
        justify="space-between"
        p="md"
        style={{
          borderBottom: '1px solid var(--mantine-color-default-border)',
        }}
      >
        <Group gap="sm">
          <Avatar color="blue" radius="xl">
            {initialOf(myProfile?.displayName ?? '?')}
          </Avatar>
          <Box>
            <Title order={4}>CelalMesenger</Title>
            <Text size="xs" c="dimmed">
              {myProfile?.displayName ?? '...'} · uçtan uca şifreli
            </Text>
          </Box>
        </Group>
        <Group gap="xs">
          <Popover
            opened={paletteMenuOpen}
            onChange={setPaletteMenuOpen}
            position="bottom-end"
            withArrow
            shadow="md"
          >
            <Popover.Target>
              <Tooltip label="Tema ve renk paleti">
                <ActionIcon
                  variant="default"
                  size="lg"
                  onClick={() => setPaletteMenuOpen((o) => !o)}
                  aria-label="Tema seç"
                >
                  <PaletteIcon size={16} />
                </ActionIcon>
              </Tooltip>
            </Popover.Target>
            <Popover.Dropdown>
              <Stack gap={4}>
                {(
                  [
                    ['auto', 'Otomatik (sistem)'],
                    ['dark', PALETTES.dark.label],
                    ['light', PALETTES.light.label],
                    ['nature', PALETTES.nature.label],
                  ] as [PaletteKey, string][]
                ).map(([key, label]) => {
                  const ItemIcon = PALETTE_ICONS[key];
                  const active = palette === key;
                  return (
                    <UnstyledButton
                      key={key}
                      onClick={() => {
                        setPalette(key);
                        setPaletteMenuOpen(false);
                      }}
                    >
                      <Group
                        gap="sm"
                        px="xs"
                        py={6}
                        style={{
                          borderRadius: 'var(--mantine-radius-default)',
                          background: active
                            ? 'var(--mantine-color-default-hover)'
                            : undefined,
                        }}
                      >
                        <ItemIcon size={16} />
                        <Text size="sm">{label}</Text>
                      </Group>
                    </UnstyledButton>
                  );
                })}
              </Stack>
            </Popover.Dropdown>
          </Popover>
          <Tooltip label="Ayarlar">
            <ActionIcon
              variant="default"
              size="lg"
              onClick={() => setSettingsOpened(true)}
              aria-label="Ayarlar"
            >
              <IconSettings size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Çıkış yap">
            <ActionIcon
              variant="default"
              size="lg"
              color="red"
              onClick={() => void handleLogout()}
              aria-label="Çıkış yap"
            >
              <IconLogout size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      <Stack gap="lg" p="md" maw={720} mx="auto">
        {/* ---------- Kişi arama ---------- */}
        <Paper withBorder radius="md" p="md">
          <Stack gap="sm">
            <Title order={5}>Yeni Sohbet</Title>
            <TextInput
              placeholder="Kişi ara (görünen ad)..."
              leftSection={<IconSearch size={16} />}
              value={searchInput}
              onChange={(e) => setSearchInput(e.currentTarget.value)}
              description="En az 2 karakter yaz; ilk 10 sonuç listelenir."
              rightSection={
                searching ? (
                  <Skeleton height={12} width={12} radius="xl" />
                ) : undefined
              }
            />
            {results.length === 0 &&
              debouncedSearch.trim().length >= 2 &&
              !searching && (
                <Text size="sm" c="dimmed">
                  Bu adla kullanıcı bulunamadı.
                </Text>
              )}
            {results.map((hit) => (
              <Group key={hit.uid} justify="space-between" wrap="nowrap">
                <Group gap="sm" wrap="nowrap">
                  <Avatar color="teal" radius="xl">
                    {initialOf(hit.profile.displayName)}
                  </Avatar>
                  <Text size="sm" fw={500}>
                    {hit.profile.displayName}
                  </Text>
                </Group>
                <Button
                  size="compact-sm"
                  variant="light"
                  leftSection={<IconMessagePlus size={14} />}
                  loading={starting === hit.uid}
                  onClick={() => void startChat(hit.uid)}
                >
                  Sohbet başlat
                </Button>
              </Group>
            ))}
          </Stack>
        </Paper>

        {/* ---------- Mevcut sohbetler ---------- */}
        <Box>
          <Title order={3} mb="md">Sohbetler</Title>
          {convsLoading ? (
            <Stack gap="xs">
              <Skeleton height={56} radius="md" />
              <Skeleton height={56} radius="md" />
            </Stack>
          ) : convs.length === 0 ? (
            <Paper withBorder radius="md" p="md">
              <Text size="sm" c="dimmed">
                Henüz sohbet yok. Yukarıdan bir görünen ad ara ve sohbet başlat.
              </Text>
            </Paper>
          ) : (
            <Stack gap="xs">
              {convs.map((conv) => {
                const otherUid = otherUidOf(conv);
                const profile = otherUid ? profiles[otherUid] : null;
                const name = profile ? profile.displayName : null;
                const lastTsText = conv.lastTs
                  ? dayjs(conv.lastTs.toDate()).format('DD.MM.YYYY HH:mm')
                  : '';
                return (
                  <UnstyledButton
                    key={conv.id}
                    w="100%"
                    onClick={() => navigate(`/chat/${conv.id}`)}
                  >
                    <Paper
                      withBorder
                      radius="md"
                      p="sm"
                      style={{ transition: 'background 120ms ease' }}
                      onMouseEnter={(e) => {
                        // Temadan bağımsız doğru hover rengi (açık/koyu)
                        e.currentTarget.style.background =
                          'var(--mantine-color-default-hover)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = '';
                      }}
                    >
                      <Group justify="space-between" wrap="nowrap">
                        <Group gap="sm" wrap="nowrap">
                          <Avatar color="blue" radius="xl">
                            {initialOf(name ?? '?')}
                          </Avatar>
                          <Box>
                            {name === null ? (
                              <Skeleton height={14} width={120} radius="sm" />
                            ) : (
                              <Text size="sm" fw={500}>
                                {name}
                              </Text>
                            )}
                            {lastTsText && (
                              <Text size="xs" c="dimmed">
                                Son mesaj: {lastTsText}
                              </Text>
                            )}
                          </Box>
                        </Group>
                        <Tooltip label="Sohbeti sil">
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteConvId(conv.id);
                            }}
                            aria-label="Sohbeti sil"
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Paper>
                  </UnstyledButton>
                );
              })}
            </Stack>
          )}
        </Box>
      </Stack>

      {/* ---------- Silme modalı ---------- */}
      {deleteConvId && (
        <DeleteChatModal
          opened
          onClose={() => setDeleteConvId(null)}
          convId={deleteConvId}
        />
      )}

      {/* ---------- Ayarlar (şifre değiştirme vb.) ---------- */}
      <SettingsModal
        opened={settingsOpened}
        onClose={() => setSettingsOpened(false)}
      />
    </Box>
  );
}
