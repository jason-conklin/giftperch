import assert from "node:assert/strict";
import test from "node:test";
import { avatarExtension, avatarFileError, isOwnedAvatarPath, ownedAvatarObject } from "./avatarStorage";

const ME = "206a3aff-dc35-4f48-bbf7-494db25887ca";
const OTHER = "e310d2ea-aa92-4b77-ba59-e59ad5fd3be3";
const SB = "https://project.supabase.co";

test("ownership mirrors the storage policies for every naming convention", () => {
  assert.equal(isOwnedAvatarPath("recipient-avatars", `${ME}/self-1.png`, ME), true);
  assert.equal(isOwnedAvatarPath("recipient-avatars", `${ME}/imported-x-1.png`, ME), true);
  assert.equal(isOwnedAvatarPath("recipient-avatars", `recipient-${ME}-1.png`, ME), true);
  assert.equal(isOwnedAvatarPath("avatars", `user-${ME}-1.png`, ME), true);
  assert.equal(isOwnedAvatarPath("avatars", `${ME}/a.png`, ME), true);
});

test("other people's objects and path tricks are never owned", () => {
  assert.equal(isOwnedAvatarPath("recipient-avatars", `${OTHER}/self-1.png`, ME), false);
  assert.equal(isOwnedAvatarPath("recipient-avatars", `recipient-${OTHER}-1.png`, ME), false);
  assert.equal(isOwnedAvatarPath("avatars", `user-${OTHER}-1.png`, ME), false);
  assert.equal(isOwnedAvatarPath("recipient-avatars", `${ME}/../${OTHER}/x.png`, ME), false);
  assert.equal(isOwnedAvatarPath("recipient-avatars", `x/recipient-${ME}-1.png`, ME), false);
  assert.equal(isOwnedAvatarPath("avatars", `recipient-${ME}-1.png`, ME), false);
  assert.equal(isOwnedAvatarPath("recipient-avatars", `user-${ME}-1.png`, ME), false);
  assert.equal(isOwnedAvatarPath("other-bucket", `${ME}/x.png`, ME), false);
  assert.equal(isOwnedAvatarPath("recipient-avatars", `${ME}/`, ME), false);
  assert.equal(isOwnedAvatarPath("recipient-avatars", "x/y.png", "not-a-uuid"), false);
});

test("only same-project public URLs resolve to owned objects", () => {
  const url = `${SB}/storage/v1/object/public/recipient-avatars/${ME}/self-1.png`;
  assert.deepEqual(ownedAvatarObject(url, ME, SB), { bucket: "recipient-avatars", path: `${ME}/self-1.png` });
  assert.equal(ownedAvatarObject(url, OTHER, SB), null);
  assert.equal(ownedAvatarObject(url.replace(SB, "https://evil.example"), ME, SB), null);
  assert.equal(ownedAvatarObject(`${SB}/storage/v1/object/public/recipient-avatars/%E0%A4%A`, ME, SB), null);
  assert.equal(ownedAvatarObject(null, ME, SB), null);
});

test("uploads are limited to safe image types under 5 MB", () => {
  assert.equal(avatarFileError({ type: "image/png", size: 1000 }), null);
  assert.equal(avatarFileError({ type: "image/avif", size: 1000 }), null);
  assert.ok(avatarFileError({ type: "image/svg+xml", size: 1000 }));
  assert.ok(avatarFileError({ type: "image/heic", size: 1000 }));
  assert.ok(avatarFileError({ type: "image/png", size: 5 * 1024 * 1024 + 1 }));
  assert.ok(avatarFileError({ type: "image/png", size: 0 }));
  assert.equal(avatarExtension({ type: "image/jpeg" }), "jpg");
});
