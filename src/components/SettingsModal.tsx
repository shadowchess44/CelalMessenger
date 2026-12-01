/**
 * SettingsModal — hesap ayarları (şu an için: şifre değiştirme).
 *
 * ŞİFRE DEĞİŞTİRME MİMARİSİ (deterministik E2EE keypair nedeniyle kritik):
 *  1) Mevcut şifre self-check ile doğrulanır (yanlış şifre reddedilir).
 *  2) YENİ salt üretilir → şifreyle YENİ deterministik keypair türetilir.
 *  3) users/{uid} dokümanındaki salt + publicKeyX25519 + publicKeyEd25519
 *     + check dörtlüsü BİRLİKTE güncellenir (firestore.rules buna izin verir;
 *     parçalı anahtar değişimi kural gereği YASAK).
 *  4) Bellekteki keypair yenilenir; tüm sohbet oturum anahtarı cache'i
 *     düşürülür (eski anahtarlar artık geçersiz).
 *  5) Bu cihazdaki local geçmiş eski anahtarla şifrelendiği İÇİN silinir —
 *     aksi hâlde çözülemeyen kayıtlar birikirdi.
 *
 * BİLİNÇLİ KISIT: eski public key'inle kurulmuş sohbetlerde karşı tarafın
 * eski mesajları yeni anahtarınla ÇÖZÜLEMEZ ("🔒 çözülemedi" görünür).
 * Bundan sonraki mesajlar karşı taraf profilini yeniden okuduğunda kurulan
 * yeni oturum anahtarıyla şifrelenir. Bu, deterministik E2EE'nin kaçınılmaz
 * sonucudur; kullanıcı akışın başında açıkça uyarılır.
 */
import { useState } from 'react';
import {
  Alert,
  Button,
  Divider,
  LoadingOverlay,
  Modal,
  PasswordInput,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle } from '@tabler/icons-react';
import { doc, getDoc } from 'firebase/firestore';
import { db, getFirebaseErrorMessage } from '../firebase';
import { useStore, type UserProfile } from '../store';
import { deriveKeyPair, verifySelfCheck } from '../crypto';
import { rotateKeysForPassword } from '../keyRotation';
import { wipeLocalDatabase } from '../localStore';

const NEW_PASSWORD_MIN = 10;

/** Zorunlu şifre politikası — Login.tsx ile aynı kural seti. */
function passwordPolicyErrors(pw: string): string[] {
  const errors: string[] = [];
  if (pw.length < NEW_PASSWORD_MIN) errors.push(`en az ${NEW_PASSWORD_MIN} karakter`);
  if (!/[a-zçğıöşü]/.test(pw)) errors.push('en az bir küçük harf');
  if (!/[A-ZÇĞİÖŞÜ]/.test(pw)) errors.push('en az bir büyük harf');
  if (!/\d/.test(pw)) errors.push('en az bir rakam');
  return errors;
}

export interface SettingsModalProps {
  opened: boolean;
  onClose: () => void;
}

export default function SettingsModal({ opened, onClose }: SettingsModalProps) {
  const user = useStore((s) => s.user);
  const keypair = useStore((s) => s.keypair);
  const setKeypair = useStore((s) => s.setKeypair);
  const clearConversationKeys = useStore((s) => s.clearConversationKeys);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleChangePassword = async (): Promise<void> => {
    setError(null);
    if (!user || !keypair) return;

    if (newPassword !== confirmPassword) {
      setError('Yeni şifreler eşleşmiyor.');
      return;
    }
    const policyErrors = passwordPolicyErrors(newPassword);
    if (policyErrors.length > 0) {
      setError(`Yeni şifre şu koşulları sağlamalı: ${policyErrors.join(', ')}.`);
      return;
    }

    setBusy(true);
    try {
      // 1) Mevcut şifre doğrulaması (profilden salt + check çekilir)
      const snap = await getDoc(doc(db, 'users', user.uid));
      if (!snap.exists()) throw new Error('Kullanıcı profili bulunamadı.');
      const profile = snap.data() as UserProfile;
      const currentPair = await deriveKeyPair(currentPassword, profile.salt);
      const ok = await verifySelfCheck(currentPair, profile.check);
      if (!ok) {
        setError('Mevcut şifre hatalı.');
        return;
      }

      // 2+3) Yeni salt + keypair + self-check + dörtlü rotasyon
      //      (kurallar yalnızca birlikte değişime izin verir)
      const newPair = await rotateKeysForPassword(user, newPassword);

      // 4) Belleği yenile + TÜM sohbet anahtarı cache'ini boşat
      //    (kullanıcıyı DEĞİL — yalnızca eski oturum anahtarlarını düşür)
      setKeypair(newPair);
      clearConversationKeys();

      // 5) Eski anahtarla şifrelenmiş local geçmişi temizle
      await wipeLocalDatabase();

      notifications.show({
        color: 'teal',
        title: 'Şifre değiştirildi',
        message:
          'Yeni anahtarların etkin. Bu cihazdaki eski geçmiş temizlendi.',
      });
      onClose();
    } catch (err) {
      setError(getFirebaseErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={busy ? () => undefined : onClose}
      centered
      title={
        <Title order={4}>Ayarlar</Title>
      }
    >
      <LoadingOverlay visible={busy} overlayProps={{ blur: 2 }} />
      <Stack gap="md">
        <Divider label="Şifre değiştir" labelPosition="left" />
        <Alert icon={<IconAlertTriangle size={16} />} color="orange" variant="light">
          <Text size="xs">
            Uçtan uca şifreleme nedeniyle şifre değiştirmek yeni bir anahtar
            çifti üretir: eski sohbetlerindeki geçmiş mesajlar
            (her iki tarafta da) "çözülemedi" olarak görünür ve bu cihazdaki
            yerel geçmişin silinir. Bu işlem geri alınamaz.
          </Text>
        </Alert>
        <PasswordInput
          label="Mevcut şifre"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.currentTarget.value)}
          disabled={busy}
        />
        <PasswordInput
          label="Yeni şifre"
          description="En az 10 karakter; küçük + büyük harf + rakam"
          value={newPassword}
          onChange={(e) => setNewPassword(e.currentTarget.value)}
          disabled={busy}
        />
        <PasswordInput
          label="Yeni şifre (tekrar)"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !busy) void handleChangePassword();
          }}
          disabled={busy}
        />
        {error && (
          <Text c="red" size="sm">
            {error}
          </Text>
        )}
        <Button
          onClick={() => void handleChangePassword()}
          loading={busy}
          disabled={
            currentPassword.length === 0 ||
            newPassword.length === 0 ||
            confirmPassword.length === 0
          }
        >
          Şifreyi değiştir
        </Button>
      </Stack>
    </Modal>
  );
}
