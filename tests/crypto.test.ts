import { describe, expect, it } from "vitest";
import {
  createKeyVault,
  exportPrivateKey,
  exportPublicKey,
  generateIdentityKeyPair,
  openKeyVault,
} from "../src/crypto/keys";
import {
  decryptText,
  encryptText,
  exportMessageKey,
  generateMessageKey,
  importMessageKey,
  unwrapKeyWithPrivate,
  wrapKeyForRecipient,
} from "../src/crypto/message";
import { createSchoolKey, openSchoolKeyFile } from "../src/crypto/school";
import { signPayload, verifyPayload } from "../src/crypto/signature";
import { exportSigningPublicKey, generateSigningKeyPair } from "../src/crypto/keys";

describe("mesaj imzası", () => {
  it("gönderen imzası doğrulanır", async () => {
    const pair = await generateSigningKeyPair();
    const publicJwk = await exportSigningPublicKey(pair);
    const input = {
      chatId: "dm_a_b",
      senderUid: "uid-a",
      timestamp: "2026-01-01T10:00:00.000Z",
      ciphertext: "c2l2cmU=",
      iv: "aXY=",
    };
    const signature = await signPayload(pair.privateKey, input);
    expect(await verifyPayload(publicJwk, input, signature)).toBe(true);
  });

  it("değiştirilen mesaj imzayı bozar", async () => {
    const pair = await generateSigningKeyPair();
    const publicJwk = await exportSigningPublicKey(pair);
    const input = {
      chatId: "dm_a_b",
      senderUid: "uid-a",
      timestamp: "2026-01-01T10:00:00.000Z",
      ciphertext: "c2l2cmU=",
      iv: "aXY=",
    };
    const signature = await signPayload(pair.privateKey, input);
    expect(await verifyPayload(publicJwk, { ...input, senderUid: "uid-b" }, signature)).toBe(false);
  });

  it("başka anahtarın imzası kabul edilmez", async () => {
    const owner = await generateSigningKeyPair();
    const stranger = await generateSigningKeyPair();
    const input = { chatId: "c", senderUid: "u", timestamp: "t", ciphertext: "x", iv: "y" };
    const forged = await signPayload(stranger.privateKey, input);
    expect(await verifyPayload(await exportSigningPublicKey(owner), input, forged)).toBe(false);
  });
});

describe("mesaj şifreleme", () => {
  it("şifreleme ve çözme aynı metni verir", async () => {
    const key = await generateMessageKey();
    const encrypted = await encryptText("merhaba dünya 🌍", key);
    const text = await decryptText(encrypted.ciphertext, encrypted.iv, key);
    expect(text).toBe("merhaba dünya 🌍");
  });

  it("yanlış anahtar ile çözme başarısız olur", async () => {
    const key = await generateMessageKey();
    const other = await generateMessageKey();
    const encrypted = await encryptText("gizli", key);
    await expect(decryptText(encrypted.ciphertext, encrypted.iv, other)).rejects.toThrow();
  });
});

describe("anahtar sarma", () => {
  it("alıcı anahtarı ile sarılan anahtar açılır", async () => {
    const recipient = await generateIdentityKeyPair();
    const recipientPublic = await exportPublicKey(recipient);
    const messageKey = await generateMessageKey();
    const raw = await exportMessageKey(messageKey);

    const wrapped = await wrapKeyForRecipient(raw, recipientPublic);
    const unwrapped = await unwrapKeyWithPrivate(wrapped, recipient.privateKey);
    const restored = await importMessageKey(unwrapped);

    const encrypted = await encryptText("sarma testi", messageKey);
    expect(await decryptText(encrypted.ciphertext, encrypted.iv, restored)).toBe("sarma testi");
  });

  it("başka kullanıcı sarılan anahtarı açamaz", async () => {
    const recipient = await generateIdentityKeyPair();
    const stranger = await generateIdentityKeyPair();
    const recipientPublic = await exportPublicKey(recipient);
    const raw = await exportMessageKey(await generateMessageKey());
    const wrapped = await wrapKeyForRecipient(raw, recipientPublic);
    await expect(unwrapKeyWithPrivate(wrapped, stranger.privateKey)).rejects.toThrow();
  });

  it("N+1 sarma: üyeler ve okul aynı anahtarı açar", async () => {
    const members = await Promise.all([
      generateIdentityKeyPair(),
      generateIdentityKeyPair(),
      generateIdentityKeyPair(),
    ]);
    const school = await generateSchoolKeyPairForTest();
    const messageKey = await generateMessageKey();
    const raw = await exportMessageKey(messageKey);
    const encrypted = await encryptText("grup mesajı", messageKey);

    const wrappedList = await Promise.all(
      members.map(async (member) => wrapKeyForRecipient(raw, await exportPublicKey(member))),
    );
    const wrappedForSchool = await wrapKeyForRecipient(raw, school.publicKey);

    const openAll = await Promise.all([
      ...members.map((member, index) => unwrapKeyWithPrivate(wrappedList[index], member.privateKey)),
      unwrapKeyWithPrivate(wrappedForSchool, school.privateKey),
    ]);

    for (const unwrapped of openAll) {
      const key = await importMessageKey(unwrapped);
      expect(await decryptText(encrypted.ciphertext, encrypted.iv, key)).toBe("grup mesajı");
    }
  });
});

describe("cihaz kasası", () => {
  it("zarf doğru parola ile açılır, yanlış parola reddedilir", async () => {
    const pair = await generateIdentityKeyPair();
    const vault = await createKeyVault(await exportPrivateKey(pair), "cok-gizli-parola");
    const restored = await openKeyVault(vault, "cok-gizli-parola");
    expect(restored).toBeTruthy();
    await expect(openKeyVault(vault, "yanlis-parola")).rejects.toThrow();
  });
});

describe("okul anahtarı", () => {
  it("dosya parola ile açılır ve şifreli mesajı çözer", async () => {
    const { publicKey, file } = await createSchoolKey("okul-parolasi-1234");
    const rawText = JSON.stringify(file);
    const opened = await openSchoolKeyFile(rawText, "okul-parolasi-1234");
    expect(opened.publicKey.x).toBe(publicKey.x);

    const messageKey = await generateMessageKey();
    const wrapped = await wrapKeyForRecipient(await exportMessageKey(messageKey), publicKey);
    const unwrapped = await unwrapKeyWithPrivate(wrapped, opened.privateKey);
    const key = await importMessageKey(unwrapped);
    const encrypted = await encryptText("denetim", messageKey);
    expect(await decryptText(encrypted.ciphertext, encrypted.iv, key)).toBe("denetim");
  });

  it("yanlış parola dosyayı açamaz", async () => {
    const { file } = await createSchoolKey("okul-parolasi-1234");
    await expect(openSchoolKeyFile(JSON.stringify(file), "baska-parola-9999")).rejects.toThrow();
  });

  it("yönetim anahtarıyla sarmalanmış kopya açılır; anahtarsız açılmaz", async () => {
    const { publicKey, file } = await createSchoolKey("yonetim-parolasi-1234");
    const escrow = JSON.stringify(file);

    // Mesaj anahtarı hem üye hem yönetim için sarılır; yönetim kopyası mesajla birlikte saklanır.
    const member = await generateIdentityKeyPair();
    const messageKey = await generateMessageKey();
    const raw = await exportMessageKey(messageKey);
    const encrypted = await encryptText("veli toplantısı yarın", messageKey);
    const wrappedForMember = await wrapKeyForRecipient(raw, await exportPublicKey(member));
    const wrappedForSchool = await wrapKeyForRecipient(raw, publicKey);

    // Yönetim: şifreli yedek (escrow) doğru yönetim parolasıyla açılır ve mesaj okunur.
    const opened = await openSchoolKeyFile(escrow, "yonetim-parolasi-1234");
    const schoolKey = await importMessageKey(
      await unwrapKeyWithPrivate(wrappedForSchool, opened.privateKey),
    );
    expect(await decryptText(encrypted.ciphertext, encrypted.iv, schoolKey)).toBe("veli toplantısı yarın");

    // Üye yalnızca kendi kopyasını açar.
    const memberKey = await importMessageKey(
      await unwrapKeyWithPrivate(wrappedForMember, member.privateKey),
    );
    expect(await decryptText(encrypted.ciphertext, encrypted.iv, memberKey)).toBe("veli toplantısı yarın");

    // Anahtarsız erişim: yanlış parola, başka kullanıcı anahtarı ve sadece açık anahtar yetmez.
    await expect(openSchoolKeyFile(escrow, "yanlis-parola-9999")).rejects.toThrow();
    const stranger = await generateIdentityKeyPair();
    await expect(unwrapKeyWithPrivate(wrappedForSchool, stranger.privateKey)).rejects.toThrow();
    await expect(unwrapKeyWithPrivate(wrappedForSchool, member.privateKey)).rejects.toThrow();
    const wrongKey = await generateMessageKey();
    await expect(decryptText(encrypted.ciphertext, encrypted.iv, wrongKey)).rejects.toThrow();
  });
});

async function generateSchoolKeyPairForTest(): Promise<{
  privateKey: CryptoKey;
  publicKey: JsonWebKey;
}> {
  const pair = await generateIdentityKeyPair();
  return { privateKey: pair.privateKey, publicKey: await exportPublicKey(pair) };
}
