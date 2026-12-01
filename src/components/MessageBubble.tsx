/**
 * MessageBubble — tek bir mesaj balonu.
 *  - Benim mesajlarım sağda (teal), karşı tarafın solda (gri).
 *  - Karşı tarafın mesajında Avatar (baş harf) + displayName.
 *  - Saat: dayjs tr locale, HH:mm (Chat.tsx'te formatlanıp `time` olarak gelir).
 *  - Durum ikonu: gönderiliyor → saat, gönderildi → check, başarısız → ünlem.
 *  - İmza doğrulanamayan mesajda "⚠️ doğrulanamadı", çözülemeyen mesajda
 *    metin yerine "🔒 çözülemedi" gösterilir.
 *  - TEPKİLER: her balonun altında emoji seçici + varsa toplu tepki çipleri.
 *  - `bubble-in` class'ı karşı taraf balonuna giriş animasyonu verir (index.css).
 */
import { useState } from 'react';
import {
  ActionIcon,
  Avatar,
  Box,
  Flex,
  Group,
  Paper,
  Popover,
  Text,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconClock,
  IconMoodPlus,
} from '@tabler/icons-react';

/** Kullanılabilir tepki emojileri. */
export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export interface MessageBubbleProps {
  /** Firestore mesaj kimliği (tepkilerde kullanılır). */
  msgId: string;
  /** Çözülen düz metin; null ise "🔒 çözülemedi" gösterilir. */
  text: string | null;
  /** dayjs ile formatlanmış saat (HH:mm) ya da null (pending). */
  time: string | null;
  /** true = benim mesajım (sağda, teal). */
  mine: boolean;
  /** Gönderim durumu. */
  status: 'sending' | 'sent' | 'failed';
  /** Okundu bilgisi: karşı taraf bu mesajı gördü (çift mavi tık). */
  read: boolean;
  /** Ed25519 imza doğrulaması geçti mi? */
  verified: boolean;
  /** Gönderenin görünen adı (Avatar baş harfi ve etiket için). */
  senderName: string;
  /** Benim uid'im (kendi tepkimi vurgulamak için). */
  myUid: string;
  /** emoji → tepki veren uid listesi. */
  reactions: Record<string, string[]>;
  /** Bir tepkiyi aç/kapa. */
  onToggleReaction: (msgId: string, emoji: string) => void;
}

/** Görünen adın ilk harfinden Avatar baş harfi üretir. */
function initialOf(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 0
    ? trimmed.charAt(0).toLocaleUpperCase('tr-TR')
    : '?';
}

export default function MessageBubble({
  msgId,
  text,
  time,
  mine,
  status,
  read,
  verified,
  senderName,
  myUid,
  reactions,
  onToggleReaction,
}: MessageBubbleProps) {
  const [pickerOpen, setPickerOpen] = useState(false);

  // Balon renkleri palet/şema değişkenlerinden gelir (3 marka paletiyle uyumlu).
  const bubbleBg = mine
    ? 'var(--mantine-primary-color-filled)'
    : 'var(--mantine-color-default)';
  const textColor = mine
    ? 'var(--mantine-primary-color-contrast)'
    : 'var(--mantine-color-default-color)';
  const timeColor = mine ? 'var(--mantine-primary-color-contrast)' : 'dimmed';

  const reactionEntries = Object.entries(reactions).filter(
    ([, uids]) => uids.length > 0
  );

  return (
    <Flex
      justify={mine ? 'flex-end' : 'flex-start'}
      align="flex-end"
      gap="xs"
      mb={6}
      wrap="nowrap"
    >
      {!mine && (
        <Avatar color="teal" size="sm" radius="xl">
          {initialOf(senderName)}
        </Avatar>
      )}

      <Box maw="75%">
        {!mine && (
          <Text size="xs" c="dimmed" mb={2} ml={4}>
            {senderName}
          </Text>
        )}

        <Paper
          px="sm"
          py="xs"
          radius="lg"
          bg={bubbleBg}
          c={textColor}
          shadow="xs"
          className={mine ? undefined : 'bubble-in'}
        >
          <Text size="sm" style={{ wordBreak: 'break-word' }}>
            {text === null ? '🔒 çözülemedi' : text}
          </Text>

          {!verified && (
            <Text size="xs" c="red.5" mt={4}>
              ⚠️ doğrulanamadı
            </Text>
          )}
          {status === 'failed' && (
            <Text size="xs" c="red.5" mt={4}>
              Gönderilemedi
            </Text>
          )}

          <Group gap={4} mt={2} justify="flex-end" wrap="nowrap">
            {time && (
              <Text size="xs" c={timeColor}>
                {time}
              </Text>
            )}
            {mine && status === 'sending' && (
              <IconClock
                size={12}
                color="var(--mantine-color-teal-1)"
                aria-label="Gönderiliyor"
              />
            )}
            {mine && status === 'sent' && !read && (
              <IconCheck
                size={12}
                color="var(--mantine-primary-color-contrast)"
                aria-label="Gönderildi"
              />
            )}
            {mine && status === 'sent' && read && (
              <span
                style={{ display: 'inline-flex', lineHeight: 0 }}
                aria-label="Okundu"
                title="Okundu"
              >
                <IconCheck
                  size={12}
                  color="var(--mantine-primary-color-contrast)"
                />
                <IconCheck
                  size={12}
                  color="var(--mantine-primary-color-contrast)"
                  style={{ marginLeft: -7 }}
                />
              </span>
            )}
            {mine && status === 'failed' && (
              <IconAlertCircle
                size={12}
                color="var(--mantine-color-red-5)"
                aria-label="Gönderilemedi"
              />
            )}
          </Group>
        </Paper>

        {/* ---------- Tepki satırı ---------- */}
        {status !== 'sending' && (
          <Group gap={4} mt={4} ml={mine ? undefined : 4} wrap="nowrap">
            {reactionEntries.map(([emoji, uids]) => (
              <ActionIcon
                key={emoji}
                size="sm"
                radius="xl"
                variant={uids.includes(myUid) ? 'filled' : 'default'}
                color={uids.includes(myUid) ? 'teal' : 'gray'}
                onClick={() => onToggleReaction(msgId, emoji)}
                aria-label={`${emoji} tepkisi (${uids.length})`}
              >
                <Text size="xs" style={{ lineHeight: 1 }}>
                  {emoji}
                  {uids.length > 1 ? ` ${uids.length}` : ''}
                </Text>
              </ActionIcon>
            ))}
            <Popover
              opened={pickerOpen}
              onChange={setPickerOpen}
              position="top"
              withArrow
              shadow="md"
            >
              <Popover.Target>
                <ActionIcon
                  size="sm"
                  radius="xl"
                  variant="subtle"
                  color="gray"
                  onClick={() => setPickerOpen((o) => !o)}
                  aria-label="Tepki ekle"
                >
                  <IconMoodPlus size={14} />
                </ActionIcon>
              </Popover.Target>
              <Popover.Dropdown>
                <Group gap={4} wrap="nowrap">
                  {REACTION_EMOJIS.map((emoji) => (
                    <ActionIcon
                      key={emoji}
                      size="lg"
                      radius="xl"
                      variant="subtle"
                      onClick={() => {
                        onToggleReaction(msgId, emoji);
                        setPickerOpen(false);
                      }}
                      aria-label={`${emoji} gönder`}
                    >
                      <Text size="lg" style={{ lineHeight: 1 }}>
                        {emoji}
                      </Text>
                    </ActionIcon>
                  ))}
                </Group>
              </Popover.Dropdown>
            </Popover>
          </Group>
        )}
      </Box>
    </Flex>
  );
}
