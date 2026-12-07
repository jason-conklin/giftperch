import assert from "node:assert/strict";
import test from "node:test";
import {
  firstNameOf,
  formatBirthdayMonthDay,
  giftProfileAvatarPath,
  giftProfileSharePath,
  importErrorCodeFrom,
  importErrorMessage,
  isPlausibleShareToken,
  splitSharedProfilePreferences,
  toPublicGiftProfile,
  trustedAvatarStoragePath,
} from "./selfProfileSharing";

const SUPABASE_URL = "https://project.supabase.co";

const row = {
  name: "  Alex Morgan ",
  notes: "Likes practical, cozy gifts.",
  birthday: "1990-04-12",
  avatar_url: `${SUPABASE_URL}/storage/v1/object/public/recipient-avatars/user-1/self-1.png`,
  avatar_icon: null,
};

const preferences = [
  { label: "Coffee", category: "interest" },
  { label: "  coffee ", category: "interest" },
  { label: "Hiking", category: null },
  { label: "Duplicate mugs", category: "avoid" },
];

test("public model keeps only allowlisted fields", () => {
  const profile = toPublicGiftProfile(
    { ...row, ...{ user_id: "secret", self_slug: "secret-token", relationship: "x" } },
    preferences,
    SUPABASE_URL,
  );
  assert.ok(profile);
  assert.deepEqual(Object.keys(profile).sort(), [
    "about",
    "avatarIcon",
    "avoidances",
    "birthdayLabel",
    "firstName",
    "hasPhoto",
    "interests",
    "name",
  ]);
  assert.equal(profile.name, "Alex Morgan");
  assert.equal(profile.firstName, "Alex");
  assert.equal(profile.birthdayLabel, "April 12");
  assert.deepEqual(profile.interests, ["Coffee", "Hiking"]);
  assert.deepEqual(profile.avoidances, ["Duplicate mugs"]);
  assert.ok(!JSON.stringify(profile).includes("secret"));
  assert.ok(!JSON.stringify(profile).includes("1990"));
  assert.equal(profile.hasPhoto, true);
  assert.ok(!JSON.stringify(profile).includes("user-1"), "storage path must not leak");
});

test("public model drops profiles without a name and empty sections", () => {
  assert.equal(toPublicGiftProfile({ ...row, name: "  " }, [], SUPABASE_URL), null);
  const profile = toPublicGiftProfile(
    { ...row, notes: "   ", birthday: null },
    [],
    SUPABASE_URL,
  );
  assert.ok(profile);
  assert.equal(profile.about, null);
  assert.equal(profile.birthdayLabel, null);
  assert.deepEqual(profile.interests, []);
  assert.deepEqual(profile.avoidances, []);
});

test("only project-hosted avatar images are trusted", () => {
  assert.deepEqual(trustedAvatarStoragePath(row.avatar_url, SUPABASE_URL), {
    bucket: "recipient-avatars",
    path: "user-1/self-1.png",
  });
  assert.equal(trustedAvatarStoragePath("https://tracker.example/pixel.png", SUPABASE_URL), null);
  assert.equal(
    trustedAvatarStoragePath(`${SUPABASE_URL}/storage/v1/object/public/private-bucket/a.png`, SUPABASE_URL),
    null,
  );
  assert.equal(
    trustedAvatarStoragePath(`${SUPABASE_URL}/storage/v1/object/public/avatars/%2e%2e/x.png`, SUPABASE_URL),
    null,
  );
  assert.equal(trustedAvatarStoragePath("not a url", SUPABASE_URL), null);
  const profile = toPublicGiftProfile(
    { ...row, avatar_url: "https://tracker.example/pixel.png" },
    [],
    SUPABASE_URL,
  );
  assert.equal(profile?.hasPhoto, false);
});

test("share token validation", () => {
  assert.ok(isPlausibleShareToken("6721e19240"));
  assert.ok(isPlausibleShareToken("Zq3_-k9AbCdEfGhIjKlMnOpQrStUvWxY"));
  assert.ok(!isPlausibleShareToken("short"));
  assert.ok(!isPlausibleShareToken("../../etc/passwd"));
  assert.ok(!isPlausibleShareToken("abc def ghi"));
  assert.ok(!isPlausibleShareToken(undefined));
  assert.equal(giftProfileSharePath("abc_DEF-123"), "/profile/abc_DEF-123");
  assert.equal(giftProfileAvatarPath("abc_DEF-123"), "/api/gift-profiles/abc_DEF-123/avatar");
});

test("helpers", () => {
  assert.equal(firstNameOf("Alex Morgan"), "Alex");
  assert.equal(firstNameOf("Cher"), "Cher");
  assert.equal(formatBirthdayMonthDay("2000-12-31"), "December 31");
  assert.equal(formatBirthdayMonthDay("not-a-date"), null);
  assert.deepEqual(splitSharedProfilePreferences(preferences).avoidances, ["Duplicate mugs"]);
});

test("import error mapping", () => {
  assert.equal(importErrorCodeFrom("own_profile"), "own_profile");
  assert.equal(importErrorCodeFrom("ERROR: profile_unavailable"), "profile_unavailable");
  assert.equal(importErrorCodeFrom("boom"), "unknown");
  assert.match(importErrorMessage("unknown", "Alex"), /Alex/);
});
