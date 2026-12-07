// Scenario tests for shareable gift profiles (migration 20261206120000).
//
// Runs ONLY against a local Supabase stack with the migration applied; it
// refuses any non-localhost URL. It creates three throwaway accounts
// (*.example.test), and removes only their recipient profiles on each run.
//
//   LOCAL_SUPABASE_URL=http://127.0.0.1:54321 //   LOCAL_SUPABASE_ANON_KEY=... LOCAL_SUPABASE_SERVICE_ROLE_KEY=... //   node scripts/verify-shareable-gift-profiles.mjs
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

const URL_ = process.env.LOCAL_SUPABASE_URL ?? "";
const ANON_KEY = process.env.LOCAL_SUPABASE_ANON_KEY ?? "";
const SERVICE_ROLE_KEY = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(URL_)) {
  console.error("Refusing to run: LOCAL_SUPABASE_URL must point at a local Supabase stack.");
  process.exit(2);
}
if (!ANON_KEY || !SERVICE_ROLE_KEY) {
  console.error("Set LOCAL_SUPABASE_ANON_KEY and LOCAL_SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(2);
}

const admin = createClient(URL_, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = () => createClient(URL_, ANON_KEY, { auth: { persistSession: false } });

const accounts = {};

async function ensureUser(key, email) {
  accounts[key] = { email, password: randomBytes(18).toString("base64url") };
  const { data: list } = await admin.auth.admin.listUsers();
  let user = list.users.find((u) => u.email === email);
  if (user) {
    // Rotate the throwaway password so the script never needs stored secrets.
    await admin.auth.admin.updateUserById(user.id, { password: accounts[key].password });
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: accounts[key].password,
      email_confirm: true,
    });
    if (error) throw error;
    user = data.user;
  }
  accounts[key].id = user.id;
  const client = anon();
  const { error } = await client.auth.signInWithPassword({ email, password: accounts[key].password });
  if (error) throw error;
  return client;
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(["PASS", name]);
  } catch (error) {
    results.push(["FAIL", name, error?.message ?? String(error)]);
  }
}

const alice = await ensureUser("alice", "verify.alice@example.test");
const ben = await ensureUser("ben", "verify.ben@example.test");
const carol = await ensureUser("carol", "verify.carol@example.test");
// Reset only these test accounts' data so the run is repeatable.
for (const key of ["alice", "ben", "carol"]) {
  await admin.from("recipient_profiles").delete().eq("user_id", accounts[key].id);
}

async function createSelfProfile(client, userId, name, extra = {}) {
  const { data, error } = await client
    .from("recipient_profiles")
    .insert({
      user_id: userId,
      name,
      notes: "Loves slow mornings.\nPrefers experiences over things.",
      birthday: "1991-04-12",
      avatar_icon: null,
      is_self: true,
      // Attempts to publish directly must be ignored by the guard trigger.
      self_slug: "weak123456",
      self_share_enabled: true,
      ...extra,
    })
    .select("id, self_slug, self_share_enabled")
    .single();
  if (error) throw error;
  const { error: prefError } = await client.from("recipient_interests").insert([
    { recipient_id: data.id, label: "Coffee", category: "interest" },
    { recipient_id: data.id, label: " coffee ", category: "interest" },
    { recipient_id: data.id, label: "Hiking", category: null },
    { recipient_id: data.id, label: "Board games", category: "interest" },
    { recipient_id: data.id, label: "Scented candles", category: "avoid" },
    { recipient_id: data.id, label: "Gift cards", category: "AVOID" },
  ]);
  if (prefError) throw prefError;
  return data;
}

let aliceSelf;
let token1;
let benCopyId;

await check("guard: direct insert cannot publish or pick a token", async () => {
  aliceSelf = await createSelfProfile(alice, accounts.alice.id, "Alice Rivera");
  assert.equal(aliceSelf.self_slug, null);
  assert.equal(aliceSelf.self_share_enabled, false);
});

await check("guard: direct update cannot publish or change the token", async () => {
  const { data, error } = await alice
    .from("recipient_profiles")
    .update({ self_slug: "hijack12345", self_share_enabled: true, notes: "Loves slow mornings.\nPrefers experiences over things." })
    .eq("id", aliceSelf.id)
    .select("self_slug, self_share_enabled")
    .single();
  assert.ifError(error);
  assert.equal(data.self_slug, null);
  assert.equal(data.self_share_enabled, false);
});

await check("anon cannot read private profiles or call share RPCs", async () => {
  const client = anon();
  const { data } = await client.from("recipient_profiles").select("id").eq("id", aliceSelf.id);
  assert.equal(data?.length ?? 0, 0);
  const rpc = await client.rpc("set_gift_profile_sharing", { p_enabled: true });
  assert.ok(rpc.error, "anon RPC should fail");
  const imp = await client.rpc("import_shared_gift_profile", { p_share_token: "x".repeat(32) });
  assert.ok(imp.error, "anon import should fail");
});

await check("another user cannot read the private self profile", async () => {
  const { data } = await ben.from("recipient_profiles").select("id").eq("id", aliceSelf.id);
  assert.equal(data?.length ?? 0, 0);
});

await check("enable sharing issues a strong token and is idempotent", async () => {
  const { data, error } = await alice.rpc("set_gift_profile_sharing", { p_enabled: true });
  assert.ifError(error);
  token1 = data[0].share_token;
  assert.match(token1, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(data[0].share_enabled, true);
  const again = await alice.rpc("set_gift_profile_sharing", { p_enabled: true });
  assert.equal(again.data[0].share_token, token1);
});

await check("enable without a self profile reports gift_profile_missing", async () => {
  const { error } = await ben.rpc("set_gift_profile_sharing", { p_enabled: true });
  assert.match(error?.message ?? "", /gift_profile_missing/);
});

await check("import rejects unknown and malformed tokens", async () => {
  for (const t of ["x".repeat(32), "bad token", "../../etc"]) {
    const { error } = await ben.rpc("import_shared_gift_profile", { p_share_token: t });
    assert.match(error?.message ?? "", /profile_unavailable/);
  }
});

await check("owner cannot import their own profile", async () => {
  const { error } = await alice.rpc("import_shared_gift_profile", { p_share_token: token1 });
  assert.match(error?.message ?? "", /own_profile/);
});

await check("import validates budgets and relationship", async () => {
  const bad = await ben.rpc("import_shared_gift_profile", {
    p_share_token: token1, p_gift_budget_min: 100, p_gift_budget_max: 20,
  });
  assert.match(bad.error?.message ?? "", /invalid_budget/);
  const neg = await ben.rpc("import_shared_gift_profile", { p_share_token: token1, p_annual_budget: -5 });
  assert.match(neg.error?.message ?? "", /invalid_budget/);
  const rel = await ben.rpc("import_shared_gift_profile", { p_share_token: token1, p_relationship: "x".repeat(61) });
  assert.match(rel.error?.message ?? "", /invalid_relationship/);
});

await check("import creates an independent copy with mapped fields", async () => {
  const { data, error } = await ben.rpc("import_shared_gift_profile", {
    p_share_token: token1,
    p_relationship: "Friend",
    p_gift_budget_min: 20,
    p_gift_budget_max: 60,
    p_annual_budget: 200,
  });
  assert.ifError(error);
  assert.equal(data[0].already_imported, false);
  benCopyId = data[0].recipient_id;
  const { data: copy } = await ben
    .from("recipient_profiles")
    .select("user_id, name, notes, birthday, relationship, gift_budget_min, gift_budget_max, annual_budget, is_self, self_slug, self_share_enabled, imported_from_profile_id, gender, avatar_url")
    .eq("id", benCopyId)
    .single();
  assert.equal(copy.user_id, accounts.ben.id);
  assert.equal(copy.name, "Alice Rivera");
  assert.equal(copy.notes, "Loves slow mornings.\nPrefers experiences over things.");
  assert.equal(copy.birthday, "1604-04-12", "only month and day are copied; 1604 marks an unknown year");
  assert.equal(copy.relationship, "Friend");
  assert.equal(Number(copy.gift_budget_min), 20);
  assert.equal(Number(copy.gift_budget_max), 60);
  assert.equal(Number(copy.annual_budget), 200);
  assert.equal(copy.is_self, false);
  assert.equal(copy.self_slug, null);
  assert.equal(copy.self_share_enabled, false);
  assert.equal(copy.imported_from_profile_id, aliceSelf.id);
  assert.equal(copy.gender, null);
  const { data: prefs } = await ben
    .from("recipient_interests")
    .select("label, category")
    .eq("recipient_id", benCopyId)
    .order("label");
  assert.deepEqual(
    prefs.map((p) => `${p.category}:${p.label}`).sort(),
    ["avoid:Gift cards", "avoid:Scented candles", "interest:Board games", "interest:Coffee", "interest:Hiking"],
  );
});

await check("re-import returns the existing copy instead of a duplicate", async () => {
  const { data, error } = await ben.rpc("import_shared_gift_profile", { p_share_token: token1 });
  assert.ifError(error);
  assert.equal(data[0].already_imported, true);
  assert.equal(data[0].recipient_id, benCopyId);
});

await check("importer edits do not affect the source, and vice versa", async () => {
  await ben.from("recipient_profiles").update({ name: "Ally", notes: "My notes" }).eq("id", benCopyId);
  await ben.from("recipient_interests").insert({ recipient_id: benCopyId, label: "Pottery", category: "interest" });
  await alice.from("recipient_profiles").update({ notes: "Updated by Alice" }).eq("id", aliceSelf.id);
  const { data: src } = await admin.from("recipient_profiles").select("name, notes").eq("id", aliceSelf.id).single();
  const { data: copy } = await admin.from("recipient_profiles").select("name, notes").eq("id", benCopyId).single();
  assert.equal(src.name, "Alice Rivera");
  assert.equal(src.notes, "Updated by Alice");
  assert.equal(copy.name, "Ally");
  assert.equal(copy.notes, "My notes");
  const { count } = await admin.from("recipient_interests").select("id", { count: "exact", head: true }).eq("recipient_id", aliceSelf.id).eq("label", "Pottery");
  assert.equal(count, 0);
  await alice.from("recipient_profiles").update({ notes: "Loves slow mornings.\nPrefers experiences over things." }).eq("id", aliceSelf.id);
});

await check("importer cannot forge import lineage directly", async () => {
  const { data, error } = await ben
    .from("recipient_profiles")
    .insert({ user_id: accounts.ben.id, name: "Forged", imported_from_profile_id: aliceSelf.id })
    .select("id, imported_from_profile_id")
    .single();
  assert.ifError(error);
  assert.equal(data.imported_from_profile_id, null);
  const upd = await ben.from("recipient_profiles").update({ imported_from_profile_id: aliceSelf.id }).eq("id", data.id).select("imported_from_profile_id").single();
  assert.equal(upd.data.imported_from_profile_id, null);
  await ben.from("recipient_profiles").delete().eq("id", data.id);
});

await check("concurrent imports create exactly one recipient", async () => {
  await ben.from("recipient_profiles").delete().eq("id", benCopyId);
  const runs = await Promise.all(
    Array.from({ length: 6 }, () => ben.rpc("import_shared_gift_profile", { p_share_token: token1 })),
  );
  runs.forEach((r) => assert.ifError(r.error));
  const ids = new Set(runs.map((r) => r.data[0].recipient_id));
  assert.equal(ids.size, 1);
  assert.equal(runs.filter((r) => r.data[0].already_imported === false).length, 1);
  const { count } = await admin
    .from("recipient_profiles")
    .select("id", { count: "exact", head: true })
    .eq("user_id", accounts.ben.id)
    .eq("imported_from_profile_id", aliceSelf.id);
  assert.equal(count, 1);
  benCopyId = [...ids][0];
  const { count: prefCount } = await admin.from("recipient_interests").select("id", { count: "exact", head: true }).eq("recipient_id", benCopyId);
  assert.equal(prefCount, 5);
});

await check("deleting the copy allows a fresh re-import", async () => {
  await ben.from("recipient_profiles").delete().eq("id", benCopyId);
  const { data, error } = await ben.rpc("import_shared_gift_profile", { p_share_token: token1 });
  assert.ifError(error);
  assert.equal(data[0].already_imported, false);
  assert.notEqual(data[0].recipient_id, benCopyId);
  benCopyId = data[0].recipient_id;
});

let token2;
await check("regenerating invalidates the previous link immediately", async () => {
  const { data, error } = await alice.rpc("regenerate_gift_profile_share_token");
  assert.ifError(error);
  token2 = data[0].share_token;
  assert.notEqual(token2, token1);
  const old = await ben.rpc("import_shared_gift_profile", { p_share_token: token1 });
  assert.match(old.error?.message ?? "", /profile_unavailable/);
  // Dedupe follows the source profile, not the token.
  const fresh = await ben.rpc("import_shared_gift_profile", { p_share_token: token2 });
  assert.equal(fresh.data[0].already_imported, true);
});

let token3;
await check("disabling revokes; re-enabling never reactivates an old token", async () => {
  const off = await alice.rpc("set_gift_profile_sharing", { p_enabled: false });
  assert.ifError(off.error);
  assert.equal(off.data[0].share_token, null);
  assert.equal(off.data[0].share_enabled, false);
  const blocked = await ben.rpc("import_shared_gift_profile", { p_share_token: token2 });
  assert.match(blocked.error?.message ?? "", /profile_unavailable/);
  const regen = await alice.rpc("regenerate_gift_profile_share_token");
  assert.match(regen.error?.message ?? "", /sharing_disabled/);
  const on = await alice.rpc("set_gift_profile_sharing", { p_enabled: true });
  token3 = on.data[0].share_token;
  assert.ok(![token1, token2].includes(token3));
  // Ben's copy survives the owner turning sharing off.
  const { count } = await admin.from("recipient_profiles").select("id", { count: "exact", head: true }).eq("id", benCopyId);
  assert.equal(count, 1);
});

await check("legacy weak token stays inert until the owner turns sharing on", async () => {
  // Simulate a pre-migration row: weak token, sharing never enabled.
  await carol.from("recipient_profiles").delete().eq("user_id", accounts.carol.id);
  const carolSelf = await createSelfProfile(carol, accounts.carol.id, "Carol Diaz");
  await admin.from("recipient_profiles").update({ self_slug: "6721e1abcd", self_share_enabled: false }).eq("id", carolSelf.id);
  const legacy = await ben.rpc("import_shared_gift_profile", { p_share_token: "6721e1abcd" });
  assert.match(legacy.error?.message ?? "", /profile_unavailable/);
  const on = await carol.rpc("set_gift_profile_sharing", { p_enabled: true });
  assert.notEqual(on.data[0].share_token, "6721e1abcd");
  assert.match(on.data[0].share_token, /^[A-Za-z0-9_-]{32}$/);
  accounts.carol.token = on.data[0].share_token;
});

await check("source account deletion leaves importer copies intact", async () => {
  const { data } = await ben.rpc("import_shared_gift_profile", { p_share_token: accounts.carol.token });
  const copyId = data[0].recipient_id;
  const { data: carolSelf } = await admin.from("recipient_profiles").select("id").eq("user_id", accounts.carol.id).eq("is_self", true).single();
  await carol.from("recipient_profiles").delete().eq("id", carolSelf.id);
  const { data: copy } = await admin.from("recipient_profiles").select("id, name, imported_from_profile_id").eq("id", copyId).single();
  assert.equal(copy.name, "Carol Diaz");
  assert.equal(copy.imported_from_profile_id, null);
  const { count } = await admin.from("recipient_interests").select("id", { count: "exact", head: true }).eq("recipient_id", copyId);
  assert.equal(count, 5);
  await ben.from("recipient_profiles").delete().eq("id", copyId);
});

await check("a self profile switched off is_self stops being shared", async () => {
  const { data, error } = await alice
    .from("recipient_profiles")
    .update({ is_self: false })
    .eq("id", aliceSelf.id)
    .select("self_slug, self_share_enabled")
    .single();
  assert.ifError(error);
  assert.equal(data.self_slug, null);
  assert.equal(data.self_share_enabled, false);
  const { error: importError } = await ben.rpc("import_shared_gift_profile", { p_share_token: token3 });
  assert.match(importError?.message ?? "", /profile_unavailable/);
});

for (const [status, name, detail] of results) console.log(`${status}  ${name}${detail ? `  -> ${detail}` : ""}`);
const failed = results.filter((r) => r[0] === "FAIL").length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
