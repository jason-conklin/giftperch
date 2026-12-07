import assert from "node:assert/strict";
import test from "node:test";
import { accountAvatarUrl, accountDisplayName, accountInitials } from "./accountIdentity";

const empty = { display_name: null, avatar_url: null };
const google = {
  email: "sam@example.com",
  user_metadata: { full_name: "Sam Rivera", avatar_url: "https://lh3.googleusercontent.com/a/x" },
};

test("saved profile values win over provider metadata", () => {
  const saved = { display_name: "Sammy", avatar_url: "https://cdn.example.com/a.png" };
  assert.equal(accountDisplayName(saved, google), "Sammy");
  assert.equal(accountAvatarUrl(saved, google), "https://cdn.example.com/a.png");
});

test("falls back to Google name and photo, then nothing", () => {
  assert.equal(accountDisplayName(empty, google), "Sam Rivera");
  assert.equal(accountAvatarUrl(empty, google), "https://lh3.googleusercontent.com/a/x");
  assert.equal(accountDisplayName({ display_name: "  ", avatar_url: null }, { email: "a@b.co" }), null);
  assert.equal(accountAvatarUrl(empty, { user_metadata: { picture: "javascript:alert(1)" } }), null);
  assert.equal(accountAvatarUrl(empty, { user_metadata: { picture: "http://insecure.example/a.png" } }), null);
});

test("initials come from the name, then the email, then GP", () => {
  assert.equal(accountInitials("Sam Rivera", "x@y.z"), "SR");
  assert.equal(accountInitials(null, "jane.doe@example.com"), "JD");
  assert.equal(accountInitials(null, "alice@example.com"), "AL");
  assert.equal(accountInitials(null, null), "GP");
});
