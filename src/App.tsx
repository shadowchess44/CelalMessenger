/**
 * App — router + auth guard + <Notifications />.
 *
 * Durum makinesi:
 *   authLoading → onAuthStateChanged'in ilk yanıtı bekleniyor (Skeleton).
 *   user yok    → Login sayfası.
 *   user var, keypair yok → Re-auth modalı (oturum kalıcıdır ama keypair
 *                            yalnızca bellekte olduğundan şifre tekrar istenir).
 *   user + keypair → ChatList (/) ve Chat (/chat/:convId) rotaları açık.
 */
import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import {
  Button,
  Center,
  Paper,
  PasswordInput,
  Skeleton,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { IconLockOpen } from '@tabler/icons-react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, getFirebaseErrorMessage } from './firebase';
import { useStore, type UserProfile } from './store';
import { deriveKeyPair, verifySelfCheck } from './crypto';
import { initPush } from './push';
import Login from './pages/Login';
import ChatList from './pages/ChatList';
import Chat from './pages/Chat';

/**
 * Re-auth kapısı: Firebase oturumu kalıcıdır (IndexedDB); sekme kapanıp
 * açıldığında auth geri yüklenir AMA keypair bellekte olmadığından şifre
 * sorulur. Salt çekilir → deriveKeyPair → verifySelfCheck.
 * Başarısızsa "Şifre hatalı" gösterilir ve tekrar sorulur.
 */
function ReAuthGate() {
  const user = useStore((s) => s.user);
  const setKeypair = useStore((s) => s.setKeypair);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (): Promise<void> => {
    if (!user || password.length === 0) return;
    setError(null);
    setBusy(true);
    try {
      const snap = await getDoc(doc(db, 'users', user.uid));
      if (!snap.exists()) {
        throw new Error('Kullanıcı profili bulunamadı.');
      }
      const profile = snap.data() as UserProfile;
      const keypair = await deriveKeyPair(password, profile.salt);
      const ok = await verifySelfCheck(keypair, profile.check);
      if (!ok) {
        setError('Şifre hatalı');
        return;
      }
      // Anahtarlar yalnızca belleğe (Zustand) yazılır.
      setKeypair(keypair);
    } catch (err) {
      setError(getFirebaseErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async (): Promise<void> => {
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Çıkış yapılamadı:', err);
    }
  };

  return (
    <Center mih="100vh" px="md">
      <Paper withBorder shadow="md" radius="md" p="xl" w="100%" maw={420}>
        <Stack gap="md">
          <Center>
            <ThemeIcon size="lg" radius="md" variant="light" color="blue">
              <IconLockOpen size={22} />
            </ThemeIcon>
          </Center>
          <Title order={3} ta="center">
            Oturumu Doğrula
          </Title>
          <Text size="sm" c="dimmed" ta="center">
            E2EE anahtarların yalnızca bellekte tutulur; güvenliğin için şifreni
            tekrar girmen gerekiyor. Şifre sunucuya gönderilmez — cihazında
            kalır.
          </Text>
          <PasswordInput
            label="Şifre"
            placeholder="Şifreni gir"
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && password.length > 0 && !busy) {
                void handleSubmit();
              }
            }}
            disabled={busy}
          />
          {error && (
            <Text c="red" size="sm">
              {error}
            </Text>
          )}
          <Button
            onClick={() => void handleSubmit()}
            loading={busy}
            disabled={password.length === 0}
          >
            Devam et
          </Button>
          <Button
            variant="subtle"
            color="gray"
            onClick={() => void handleLogout()}
          >
            Bu hesaptan çıkış yap
          </Button>
        </Stack>
      </Paper>
    </Center>
  );
}

/** authLoading sırasında gösterilen tam ekran iskelet. */
function LoadingScreen() {
  return (
    <Center mih="100vh">
      <Stack w="100%" maw={420} px="md" gap="sm">
        <Skeleton height={26} radius="sm" />
        <Skeleton height={16} radius="sm" />
        <Skeleton height={16} radius="sm" />
        <Skeleton height={44} radius="sm" />
        <Skeleton height={16} radius="sm" />
        <Skeleton height={16} radius="sm" />
      </Stack>
    </Center>
  );
}

export default function App() {
  const user = useStore((s) => s.user);
  const keypair = useStore((s) => s.keypair);
  const authLoading = useStore((s) => s.authLoading);
  const setUser = useStore((s) => s.setUser);
  const setAuthLoading = useStore((s) => s.setAuthLoading);
  const reset = useStore((s) => s.reset);

  // Firebase auth dinleyicisi: tek yerde, cleanup'lı.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u: User | null) => {
      setUser(u);
      setAuthLoading(false);
      if (u) {
        // Anlık bildirimler: izin iste + FCM token'ı kaydet (best-effort).
        void initPush(u);
      }
      if (!u) {
        // Çıkış: bellekteki tüm kripto materyalini temizle.
        reset();
      }
    });
    return () => unsubscribe();
  }, [setUser, setAuthLoading, reset]);

  if (authLoading) {
    return (
      <>
        <Notifications />
        <LoadingScreen />
      </>
    );
  }

  // Oturum var ama anahtarlar bellekte yok → re-auth.
  if (user && !keypair) {
    return (
      <>
        <Notifications />
        <ReAuthGate />
      </>
    );
  }

  return (
    <HashRouter>
      <Notifications />
      <Routes>
        <Route
          path="/login"
          element={user && keypair ? <Navigate to="/" replace /> : <Login />}
        />
        <Route
          path="/"
          element={
            user && keypair ? <ChatList /> : <Navigate to="/login" replace />
          }
        />
        <Route
          path="/chat/:convId"
          element={
            user && keypair ? <Chat /> : <Navigate to="/login" replace />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </HashRouter>
  );
}
