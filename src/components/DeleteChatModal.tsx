/**
 * DeleteChatModal — sohbet silme modalı (Chat ve ChatList ortak kullanır).
 *
 * 3 seçenek:
 *  1) "Her iki taraf için kalıcı sil": messages koleksiyonu PARÇALI silinir
 *     (writeBatch limit 500 → güvenli tarafta kalmak için 450'lik gruplar),
 *     sonra conversations/{id} deleteDoc edilir, kendi local kayıtlarımız
 *     silinir ve ChatList'e dönülür. (Bilinçli tasarım: X silerse Y için
 *     de KAYBOLUR — mesajlar sunucudan kaldırıldığı için her iki taraf erişemez.)
 *  2) "Sadece bu cihazdan sil": yalnızca IndexedDB'deki local kayıtlar silinir.
 *  3) "Vazgeç": modal kapanır, hiçbir şey silinmez.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  Center,
  LoadingOverlay,
  Modal,
  Stack,
  Text,
  ThemeIcon,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle } from '@tabler/icons-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  writeBatch,
} from 'firebase/firestore';
import { db, getFirebaseErrorMessage } from '../firebase';
import { useStore } from '../store';
import { deleteLocalConversation } from '../localStore';

/** Parçalı silmede kullanılan güvenli batch boyutu (limit 500'ün altında). */
const DELETE_BATCH_SIZE = 450;

export interface DeleteChatModalProps {
  opened: boolean;
  onClose: () => void;
  /** Silinecek sohbetin Firestore ID'si. */
  convId: string;
}

export default function DeleteChatModal({
  opened,
  onClose,
  convId,
}: DeleteChatModalProps) {
  const navigate = useNavigate();
  const dropConversationKeys = useStore((s) => s.dropConversationKeys);
  const [busy, setBusy] = useState(false);

  /** Silme sonrası ortak bitiş: cache temizle → modal kapat → ChatList'e dön. */
  const finishLocally = (): void => {
    dropConversationKeys(convId);
    onClose();
    navigate('/', { replace: true });
  };

  /** "Her iki taraf için kalıcı sil" akışı. */
  const handleDeleteForAll = async (): Promise<void> => {
    setBusy(true);
    try {
      // 1) messages'u PARÇALI sil (batch limit 500 → 450'lik gruplar)
      const msgsRef = collection(db, 'conversations', convId, 'messages');
      for (;;) {
        const snap = await getDocs(query(msgsRef, limit(DELETE_BATCH_SIZE)));
        if (snap.empty) break;
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        if (snap.size < DELETE_BATCH_SIZE) break;
      }

      // 2) Sohbet dokümanını sil → iki taraf için de erişim biter
      await deleteDoc(doc(db, 'conversations', convId));

      // 3) Kendi local şifreli geçmişimizi sil
      await deleteLocalConversation(convId);

      finishLocally();
      notifications.show({
        color: 'teal',
        title: 'Sohbet silindi',
        message: 'Sohbet her iki taraf için kalıcı olarak silindi.',
      });
    } catch (err) {
      console.error('Kalıcı silme hatası:', err);
      notifications.show({
        color: 'red',
        title: 'Hata',
        message: getFirebaseErrorMessage(err),
      });
    } finally {
      setBusy(false);
    }
  };

  /** "Sadece bu cihazdan sil" akışı. */
  const handleDeleteForMe = async (): Promise<void> => {
    setBusy(true);
    try {
      await deleteLocalConversation(convId);
      finishLocally();
      notifications.show({
        color: 'teal',
        title: 'Silindi',
        message: 'Sohbet yalnızca bu cihazdan silindi.',
      });
    } catch (err) {
      console.error('Local silme hatası:', err);
      notifications.show({
        color: 'red',
        title: 'Hata',
        message: getFirebaseErrorMessage(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={busy ? () => undefined : onClose}
      centered
      title="Sohbeti Sil"
    >
      <LoadingOverlay visible={busy} overlayProps={{ blur: 2 }} />
      <Stack gap="md">
        <Center>
          <ThemeIcon size="lg" radius="md" variant="light" color="red">
            <IconAlertTriangle size={22} />
          </ThemeIcon>
        </Center>
        <Text size="sm" ta="center" fw={500}>
          Bu sohbet HER İKİ TARAF için kalıcı olarak silinecek. Emin misin?
        </Text>
        <Text size="xs" c="dimmed" ta="center">
          Kalıcı silme geri alınamaz: tüm mesajlar ve sohbet dokümanı
          Firestore'dan kaldırılır, her iki tarafın da erişimi kaybolur.
          "Sadece bu cihaz" seçeneği sunucudaki hiçbir veriyi silmez.
        </Text>
        <Button
          color="red"
          onClick={() => void handleDeleteForAll()}
          loading={busy}
        >
          Her iki taraf için kalıcı sil
        </Button>
        <Button
          variant="default"
          onClick={() => void handleDeleteForMe()}
          disabled={busy}
        >
          Sadece bu cihazdan sil
        </Button>
        <Button variant="subtle" onClick={onClose} disabled={busy}>
          Vazgeç
        </Button>
      </Stack>
    </Modal>
  );
}
