/**
 * Login — Mantine Tabs ile "Giriş" / "Kayıt".
 *
 * KAYIT: createUserWithEmailAndPassword → generateSalt() → deriveKeyPair()
 *        → createSelfCheck() → users/{uid} dokümanı → keypair SADECE Zustand'a.
 * GİRİŞ: signInWithEmailAndPassword → salt çek → deriveKeyPair →
 *        verifySelfCheck → keypair Zustand'a.
 * "Sistem testi" butonu crypto.runSelfTests()'i tetikler.
 */
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Center,
  Modal,
  Paper,
  PasswordInput,
  Progress,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
  ThemeIcon,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconLock, IconTestPipe } from '@tabler/icons-react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, getFirebaseErrorMessage } from '../firebase';
import { useStore } from '../store';
import {
  bytesToBase64,
  createSelfCheck,
  deriveKeyPair,
  generateSalt,
  initCrypto,
  runSelfTests,
  verifySelfCheck,
} from '../crypto';
import { rotateKeysForPassword } from '../keyRotation';
import { wipeLocalDatabase } from '../localStore';

/** Görünen ad kuralları. */
const NAME_MIN = 3;
const NAME_MAX = 20;
/** Şifre kuralları. */
const PASSWORD_MIN = 10;

/**
 * Zorunlu şifre politikası (öneri #4 — çevrimdışı kırma maliyetini artırır):
 *   en az 10 karakter + küçük harf + büyük harf + rakam.
 * İhlal listesini döndürür; boş dizi = uygun.
 */
function passwordPolicyErrors(pw: string): string[] {
  const errors: string[] = [];
  if (pw.length < PASSWORD_MIN) errors.push(`en az ${PASSWORD_MIN} karakter`);
  if (!/[a-zçğıöşü]/.test(pw)) errors.push('en az bir küçük harf');
  if (!/[A-ZÇĞİÖŞÜ]/.test(pw)) errors.push('en az bir büyük harf');
  if (!/\d/.test(pw)) errors.push('en az bir rakam');
  return errors;
}

/**
 * Basit şifre güç skoru (0-4):
 * uzunluk ≥ 8, uzunluk ≥ 12, büyük+küçük harf karışımı, rakam, sembol.
 */
function passwordScore(pw: string): number {
  let score = 0;
  if (pw.length >= PASSWORD_MIN) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return Math.min(score, 4);
}

const SCORE_COLORS = ['red', 'orange', 'yellow', 'teal', 'green'] as const;
const SCORE_LABELS = [
  'Çok zayıf',
  'Zayıf',
  'Orta',
  'Güçlü',
  'Çok güçlü',
] as const;

type LoginTab = 'login' | 'register';

export default function Login() {
  const navigate = useNavigate();
  const setUser = useStore((s) => s.setUser);
  const setKeypair = useStore((s) => s.setKeypair);

  const [tab, setTab] = useState<LoginTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [resetModalOpened, setResetModalOpened] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [needsKeyRecovery, setNeedsKeyRecovery] = useState(false);
  const lastCredRef = useRef<UserCredential | null>(null);

  const score = passwordScore(password);

  /** Konsol tabanlı kripto self-test'ini çalıştırır. */
  const handleSelfTest = async (): Promise<void> => {
    setTesting(true);
    try {
      await initCrypto();
      const { passed, failed } = await runSelfTests();
      if (failed === 0) {
        notifications.show({
          color: 'teal',
          title: 'Sistem testi',
          message: `Tüm testler geçti (${passed}/${
            passed + failed
          }). Ayrıntılar konsolda (F12).`,
        });
      } else {
        notifications.show({
          color: 'red',
          title: 'Sistem testi',
          message: `${failed} test başarısız! Konsolu (F12) kontrol et.`,
        });
      }
    } catch (err) {
      console.error('Sistem testi hatası:', err);
      notifications.show({
        color: 'red',
        title: 'Sistem testi',
        message: 'Test çalıştırılamadı, konsolu kontrol et.',
      });
    } finally {
      setTesting(false);
    }
  };

  /** KAYIT akışı — spec'teki 4 adımın birebir uygulanması. */
  const handleRegister = async (): Promise<void> => {
    setError(null);
    const name = displayName.trim();
    const mail = email.trim();

    if (name.length < NAME_MIN || name.length > NAME_MAX) {
      setError(`Görünen ad ${NAME_MIN}-${NAME_MAX} karakter olmalı.`);
      return;
    }
    const policyErrors = passwordPolicyErrors(password);
    if (policyErrors.length > 0) {
      setError(`Şifre şu koşulları sağlamalı: ${policyErrors.join(', ')}.`);
      return;
    }

    setBusy(true);
    try {
      // 1) Firebase Auth kaydı
      const cred = await createUserWithEmailAndPassword(auth, mail, password);

      // 2) Salt üret → deterministik keypair türet → self-check oluştur
      const salt = generateSalt();
      const keypair = await deriveKeyPair(password, salt);
      const check = await createSelfCheck(keypair);

      // 3) users/{uid} dokümanı (yalnızca PUBLIC alanlar; private key ASLA yazılmaz)
      await setDoc(doc(db, 'users', cred.user.uid), {
        displayName: name,
        displayNameLower: name.toLowerCase(),
        email: mail,
        salt,
        publicKeyX25519: bytesToBase64(keypair.x25519.publicKey),
        publicKeyEd25519: bytesToBase64(keypair.ed25519.publicKey),
        check,
        createdAt: serverTimestamp(),
      });

      // 4) keypair SADECE Zustand'a (bellek). Yenilenince Re-auth modalı sorar.
      setUser(cred.user);
      setKeypair(keypair);
      notifications.show({
        color: 'teal',
        title: 'Kayıt tamam',
        message: 'Hoş geldin! Artık uçtan uca şifreli sohbet başlatabilirsin.',
      });
      navigate('/');
    } catch (err) {
      setError(getFirebaseErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  /** GİRİŞ akışı. */
  const handleLogin = async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      const cred = await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );
      lastCredRef.current = cred;
      const snap = await getDoc(doc(db, 'users', cred.user.uid));
      if (!snap.exists()) {
        throw new Error('Kullanıcı profili bulunamadı.');
      }
      const profile = snap.data() as {
        salt: string;
        check: { ct: string; nonce: string };
      };
      const keypair = await deriveKeyPair(password, profile.salt);
      const ok = await verifySelfCheck(keypair, profile.check);
      if (!ok) {
        // Firebase şifresi doğru ama E2EE anahtarları eşleşmiyor → tipik
        // senaryo: şifre sıfırlama postası sonrası giriş. Kurtarma gerekir.
        setNeedsKeyRecovery(true);
        throw new Error(
          'Bu şifre E2EE anahtarlarınla eşleşmiyor. Şifreni sıfırladıysan aşağıdaki kurtarma adımını kullan.'
        );
      }
      setNeedsKeyRecovery(false);
      setUser(cred.user);
      setKeypair(keypair);
      navigate('/');
    } catch (err) {
      setError(getFirebaseErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  /** Firebase posta sıfırlama bağlantısı gönderir (E2EE uyarısıyla). */
  const handleSendResetEmail = async (): Promise<void> => {
    setError(null);
    setResetBusy(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      notifications.show({
        color: 'teal',
        title: 'Posta gönderildi',
        message:
          'E-postana sıfırlama bağlantısı gönderdik. Bağlantı Firebase tarafından gönderilir.',
      });
      setResetModalOpened(false);
    } catch (err) {
      setError(getFirebaseErrorMessage(err));
    } finally {
      setResetBusy(false);
    }
  };

  /**
   * ANAHTAR KURTARMA: Firebase şifresi yeni ama E2EE anahtarları eski →
   * yeni şifreyle yeni keypair üret (geçmiş mesajlar kurtarılamaz).
   */
  const handleKeyRecovery = async (): Promise<void> => {
    const cred = lastCredRef.current;
    if (!cred) return;
    setError(null);
    setBusy(true);
    try {
      const keypair = await rotateKeysForPassword(cred.user, password);
      await wipeLocalDatabase().catch(() => undefined);
      setNeedsKeyRecovery(false);
      setUser(cred.user);
      setKeypair(keypair);
      notifications.show({
        color: 'orange',
        title: 'Anahtarlar yenilendi',
        message:
          'Yeni anahtarların etkin. Geçmiş mesajların kurtarılamadı; bu cihazdaki yerel geçmiş temizlendi.',
      });
      navigate('/');
    } catch (err) {
      setError(getFirebaseErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Center mih="100vh" px="md" py="xl">
      <Paper withBorder shadow="md" radius="md" p="xl" w="100%" maw={440}>
        <Stack gap="md">
          <Center>
            <ThemeIcon size="xl" radius="md" variant="gradient">
              <IconLock size={26} />
            </ThemeIcon>
          </Center>
          <Title order={2} ta="center" c="teal">
            CelalMesenger
          </Title>
          <Text size="sm" c="dimmed" ta="center">
            Güvenli mesajlaşma
          </Text>

          <Tabs
            value={tab}
            onChange={(value) => {
              setTab(value === 'register' ? 'register' : 'login');
              setError(null);
            }}
          >
            <Tabs.List grow>
              <Tabs.Tab value="login">Giriş</Tabs.Tab>
              <Tabs.Tab value="register">Kayıt</Tabs.Tab>
            </Tabs.List>

            {/* ---------------- GİRİŞ ---------------- */}
            <Tabs.Panel value="login" pt="md">
              <Stack gap="sm">
                <TextInput
                  label="E-posta"
                  placeholder="ornek@mail.com"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.currentTarget.value)}
                  disabled={busy}
                />
                <PasswordInput
                  label="Şifre"
                  placeholder="Şifren"
                  value={password}
                  onChange={(e) => setPassword(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !busy) void handleLogin();
                  }}
                  disabled={busy}
                />
                {error && (
                  <Text c="red" size="sm">
                    {error}
                  </Text>
                )}
                <Button
                  onClick={() => void handleLogin()}
                  loading={busy}
                  disabled={email.length === 0 || password.length === 0}
                >
                  Giriş yap
                </Button>
                <Button
                  variant="subtle"
                  size="compact-sm"
                  onClick={() => setResetModalOpened(true)}
                >
                  Şifremi unuttum
                </Button>
                {needsKeyRecovery && lastCredRef.current && (
                  <Alert color="orange" variant="light">
                    <Text size="xs" mb="xs">
                      Firebase şifren doğrulandı ama uçtan uca şifreleme
                      anahtarların bu şifreyle eşleşmiyor. Şifre sıfırlama
                      postası kullandıysan geçmiş mesajların kurtarılamaz;
                      yeni anahtar çifti oluşturup devam edebilirsin.
                    </Text>
                    <Button
                      size="compact-sm"
                      color="orange"
                      onClick={() => void handleKeyRecovery()}
                      loading={busy}
                    >
                      Geçmişi silip anahtarları yenile
                    </Button>
                  </Alert>
                )}
              </Stack>
            </Tabs.Panel>

            {/* ---------------- KAYIT ---------------- */}
            <Tabs.Panel value="register" pt="md">
              <Stack gap="sm">
                <TextInput
                  label="Görünen ad"
                  placeholder="Örn: AyşeKaya"
                  description={`${NAME_MIN}-${NAME_MAX} karakter, diğerleri seni bu adla arayacak`}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.currentTarget.value)}
                  disabled={busy}
                  maxLength={NAME_MAX}
                />
                <TextInput
                  label="E-posta"
                  placeholder="ornek@mail.com"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.currentTarget.value)}
                  disabled={busy}
                />
                <PasswordInput
                  label="Şifre"
                  placeholder="En az 10 karakter"
                  value={password}
                  onChange={(e) => setPassword(e.currentTarget.value)}
                  disabled={busy}
                />
                {password.length > 0 && (
                  <Stack gap={4}>
                    <Progress
                      value={(score / 4) * 100}
                      color={SCORE_COLORS[score]}
                      size="xs"
                    />
                    <Text size="xs" c="dimmed">
                      Güç: {SCORE_LABELS[score]}
                    </Text>
                  </Stack>
                )}
                <Text size="xs" c="orange" ta="center">
                  Uçtan uca şifreleme: şifreni UNUTURSAN veya KAYBEDERSEN
                  geçmiş mesajların kurtarılamaz — şifre sunucuda tutulmaz.
                  Lütfen güçlü ve hatırlayacağın bir şifre seç.
                </Text>
                {error && (
                  <Text c="red" size="sm">
                    {error}
                  </Text>
                )}
                <Button
                  onClick={() => void handleRegister()}
                  loading={busy}
                  disabled={
                    displayName.trim().length < NAME_MIN ||
                    email.length === 0 ||
                    password.length < PASSWORD_MIN
                  }
                >
                  Hesap oluştur
                </Button>
              </Stack>
            </Tabs.Panel>
          </Tabs>

          {/* Şifre sıfırlama postası modalı */}
          <Modal
            opened={resetModalOpened}
            onClose={() => setResetModalOpened(false)}
            centered
            title="Şifre sıfırlama"
          >
            <Stack gap="md">
              <Alert color="orange" variant="light">
                <Text size="xs">
                  Firebase, e-postana sıfırlama bağlantısı gönderir. Ancak
                  uçtan uca şifreleme nedeniyle anahtarların kurtarılmaz:
                  yeni şifreyle giriş yaptığında "Geçmişi silip anahtarları
                  yenile" adımını çalıştırman gerekir. Eski mesajlar silinir.
                </Text>
              </Alert>
              <TextInput
                label="E-posta"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.currentTarget.value)}
                disabled={resetBusy}
              />
              <Button
                onClick={() => void handleSendResetEmail()}
                loading={resetBusy}
                disabled={email.trim().length === 0}
              >
                Sıfırlama bağlantısı gönder
              </Button>
            </Stack>
          </Modal>

          {/* Gizli küçük sistem testi butonu */}
          <Button
            variant="subtle"
            color="gray"
            size="compact-xs"
            leftSection={<IconTestPipe size={12} />}
            loading={testing}
            onClick={() => void handleSelfTest()}
          >
            Sistem testi
          </Button>
        </Stack>
      </Paper>
    </Center>
  );
}
