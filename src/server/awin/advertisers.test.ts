import assert from "node:assert/strict";
import test from "node:test";
import {
  AWIN_APPROVED_ADVERTISERS,
  assertAwinImportContext,
  createAwinImportContext,
  findAwinAdvertiserById,
  findRecommendationEnabledAwinAdvertiserById,
  getConfiguredLegacyAwinFeedId,
  getConfiguredLegacyAwinImagePreference,
  getImportEnabledAwinAdvertisers,
  isAwinProductDestinationCurrent,
  isApprovedAwinAdvertiserId,
  resolveAwinAdvertiser,
  type AwinAdvertiserConfig,
} from "./advertisers";
import { AWIN_PROVIDER } from "./types";

const disabledAdvertiser: AwinAdvertiserConfig = {
  key: "disabled-test",
  advertiserId: "100833",
  displayName: "Disabled Test Advertiser",
  locale: "en_US",
  importEnabled: false,
  recommendationEnabled: false,
  matchingPolicy: "standard",
};

test("Piscifun remains the default enabled Awin advertiser", () => {
  const defaultAdvertiser = resolveAwinAdvertiser();
  const explicitAdvertiser = resolveAwinAdvertiser("89509");

  assert.equal(defaultAdvertiser.key, "piscifun");
  assert.equal(defaultAdvertiser.advertiserId, "89509");
  assert.equal(defaultAdvertiser.locale, "en_US");
  assert.equal(defaultAdvertiser.importEnabled, true);
  assert.equal(defaultAdvertiser.recommendationEnabled, true);
  assert.equal(defaultAdvertiser.matchingPolicy, "piscifun-fishing");
  assert.equal(explicitAdvertiser.key, defaultAdvertiser.key);
});

test("the Joined-program allowlist permits only the authoritative advertiser IDs", () => {
  assert.equal(AWIN_APPROVED_ADVERTISERS.length, 27);
  for (const advertiser of AWIN_APPROVED_ADVERTISERS) {
    assert.equal(isApprovedAwinAdvertiserId(advertiser.advertiserId), true);
  }

  assert.equal(isApprovedAwinAdvertiserId("119395"), false);
  assert.equal(isApprovedAwinAdvertiserId("unknown"), false);
});

test("approved expansion enables only the four selected advertisers", () => {
  const expected = [
    ["stila", "116637", "stila-beauty", 220],
    ["outin", "36144", "outin-coffee", 150],
    ["select-brands", "122936", "select-brands-kitchen", 180],
    ["billion-dollar-beauty", "22999", "billion-dollar-beauty", 200],
  ] as const;
  for (const [key, advertiserId, policy, minimum] of expected) {
    const advertiser = resolveAwinAdvertiser(key);
    assert.equal(advertiser.advertiserId, advertiserId);
    assert.equal(advertiser.matchingPolicy, policy);
    assert.equal(advertiser.importEnabled, true);
    assert.equal(advertiser.recommendationEnabled, true);
    assert.equal(advertiser.importSafeguards?.minimumValidProducts, minimum);
  }

  assert.equal(isApprovedAwinAdvertiserId("119085"), true);
  assert.equal(isApprovedAwinAdvertiserId("24836"), true);
  assert.equal(findAwinAdvertiserById("119085"), null);
  assert.equal(findAwinAdvertiserById("24836"), null);
  assert.throws(() => resolveAwinAdvertiser("119085"), /Unknown Awin advertiser/);
  assert.throws(() => resolveAwinAdvertiser("24836"), /Unknown Awin advertiser/);
});

test("brkox and ROCKBROS are enabled only for model-display and cycling contexts", () => {
  const brkox = resolveAwinAdvertiser("brkox");
  const rockbros = resolveAwinAdvertiser("rockbros");

  assert.equal(brkox.advertiserId, "129093");
  assert.equal(brkox.matchingPolicy, "brkox-model-display");
  assert.equal(brkox.importSafeguards?.minimumValidProducts, 600);
  assert.equal(brkox.importSafeguards?.minimumRetentionRatio, 0.75);
  assert.equal(rockbros.advertiserId, "58007");
  assert.equal(rockbros.matchingPolicy, "magicshine-cycling");
  assert.equal(rockbros.importSafeguards?.minimumValidProducts, 6_000);
  assert.equal(isApprovedAwinAdvertiserId("58007"), true);
  assert.equal(findRecommendationEnabledAwinAdvertiserById("129093")?.key, "brkox");
  assert.equal(findRecommendationEnabledAwinAdvertiserById("58007")?.key, "rockbros");
});

test("Crown and Paw and Sunaofe are enabled only for their specific gift contexts", () => {
  const crownAndPaw = resolveAwinAdvertiser("crown-and-paw");
  const sunaofe = resolveAwinAdvertiser("sunaofe-us");

  assert.equal(crownAndPaw.advertiserId, "57823");
  assert.equal(crownAndPaw.importEnabled, true);
  assert.equal(crownAndPaw.recommendationEnabled, true);
  assert.equal(crownAndPaw.matchingPolicy, "crown-and-paw-pets");
  assert.equal(crownAndPaw.importSafeguards?.minimumValidProducts, 15_000);

  assert.equal(isApprovedAwinAdvertiserId("122512"), true);
  assert.equal(sunaofe.advertiserId, "122512");
  assert.equal(sunaofe.importEnabled, true);
  assert.equal(sunaofe.recommendationEnabled, true);
  assert.equal(sunaofe.matchingPolicy, "sunaofe-office");
  assert.equal(sunaofe.importSafeguards?.minimumValidProducts, 100);
});

test("Nexbie and Promeed are enabled only through their narrow matching policies", () => {
  const nexbie = resolveAwinAdvertiser("nexbie");
  const promeed = resolveAwinAdvertiser("promeed");

  assert.equal(nexbie.advertiserId, "125856");
  assert.equal(nexbie.importEnabled, true);
  assert.equal(nexbie.recommendationEnabled, true);
  assert.equal(nexbie.matchingPolicy, "nexbie-hobbies");
  assert.equal(nexbie.importSafeguards?.minimumValidProducts, 60);

  assert.equal(promeed.advertiserId, "100833");
  assert.equal(promeed.importEnabled, true);
  assert.equal(promeed.recommendationEnabled, true);
  assert.equal(promeed.matchingPolicy, "promeed-bedding");
  assert.equal(promeed.importSafeguards?.minimumValidProducts, 600);
  assert.equal(
    findRecommendationEnabledAwinAdvertiserById("125856")?.key,
    "nexbie",
  );
  assert.equal(
    findRecommendationEnabledAwinAdvertiserById("100833")?.key,
    "promeed",
  );
});

test("LoveIsARose is approved for legacy-feed imports and catalog recommendations", () => {
  const loveIsARose = resolveAwinAdvertiser("love-is-a-rose");

  assert.equal(isApprovedAwinAdvertiserId("96879"), true);
  assert.equal(loveIsARose.advertiserId, "96879");
  assert.equal(loveIsARose.displayName, "LoveIsARose.com");
  assert.equal(loveIsARose.locale, "en_US");
  assert.equal(loveIsARose.importEnabled, true);
  assert.equal(loveIsARose.recommendationEnabled, true);
  assert.equal(loveIsARose.matchingPolicy, "love-is-a-rose");
  assert.equal(loveIsARose.importSafeguards?.minimumValidProducts, 400);
  assert.deepEqual(loveIsARose.feed, {
    format: "legacy-csv-gzip",
    feedId: "113072",
    language: "English",
    currency: "USD",
    imagePreference: "merchant-first",
  });
  assert.equal(
    getConfiguredLegacyAwinFeedId({
      advertiserId: loveIsARose.advertiserId,
      locale: loveIsARose.locale,
    }),
    "113072",
  );
  assert.equal(
    getConfiguredLegacyAwinImagePreference({
      advertiserId: loveIsARose.advertiserId,
      locale: loveIsARose.locale,
    }),
    "merchant-first",
  );
  assert.equal(
    getImportEnabledAwinAdvertisers().some(
      (advertiser) => advertiser.advertiserId === "96879",
    ),
    true,
  );
  assert.equal(
    findRecommendationEnabledAwinAdvertiserById("96879")?.key,
    "love-is-a-rose",
  );
});

test("unjoined advertisers are unavailable to imports and runtime recommendations", () => {
  assert.throws(
    () => resolveAwinAdvertiser("fosi-audio"),
    /not approved/,
  );
  assert.equal(findAwinAdvertiserById("119395"), null);
  assert.equal(findRecommendationEnabledAwinAdvertiserById("119395"), null);
  assert.equal(
    getImportEnabledAwinAdvertisers().some(
      (advertiser) => advertiser.advertiserId === "119395",
    ),
    false,
  );

  const bonheur = resolveAwinAdvertiser("bonheur-jewelry");
  assert.equal(bonheur.advertiserId, "90759");
  assert.equal(bonheur.importEnabled, true);
  assert.equal(bonheur.recommendationEnabled, true);
});

test("Giftlab is enabled for imports and catalog recommendations", () => {
  const giftlab = resolveAwinAdvertiser("giftlab");
  assert.equal(giftlab.advertiserId, "95201");
  assert.equal(giftlab.locale, "en_US");
  assert.equal(giftlab.importEnabled, true);
  assert.equal(giftlab.recommendationEnabled, true);
  assert.equal(giftlab.requireVerifiedProductDestination, true);
  assert.equal(giftlab.destinationValidationMaxAgeHours, 72);
  assert.deepEqual(giftlab.destinationValidationHosts, ["giftlab.com"]);
  assert.equal(
    findRecommendationEnabledAwinAdvertiserById("95201")?.key,
    "giftlab",
  );
  assert.equal(giftlab.matchingPolicy, "giftlab-personalized");
  assert.equal(giftlab.importSafeguards?.minimumValidProducts, 2000);
  assert.deepEqual(giftlab.feed, {
    format: "legacy-csv-gzip",
    feedId: "105668",
    language: "English",
    currency: "USD",
  });
  assert.equal(
    getConfiguredLegacyAwinImagePreference({
      advertiserId: giftlab.advertiserId,
      locale: giftlab.locale,
    }),
    "aw-first",
  );
});

test("Giftlab destination eligibility requires a recent valid catalog verdict", () => {
  const now = Date.parse("2026-10-26T20:00:00.000Z");
  const fresh = new Date(now - 71 * 60 * 60 * 1_000).toISOString();
  const stale = new Date(now - 73 * 60 * 60 * 1_000).toISOString();

  assert.equal(
    isAwinProductDestinationCurrent({
      advertiserId: "95201",
      status: "valid",
      checkedAt: fresh,
      now,
    }),
    true,
  );
  for (const [status, checkedAt] of [
    ["valid", stale],
    ["valid", null],
    ["invalid", fresh],
    ["uncertain", fresh],
    ["unchecked", fresh],
  ] as const) {
    assert.equal(
      isAwinProductDestinationCurrent({
        advertiserId: "95201",
        status,
        checkedAt,
        now,
      }),
      false,
    );
  }

  assert.equal(
    isAwinProductDestinationCurrent({
      advertiserId: "89509",
      status: "unchecked",
      checkedAt: null,
      now,
    }),
    true,
  );
  assert.equal(
    isAwinProductDestinationCurrent({
      advertiserId: "90759",
      status: "unchecked",
      checkedAt: null,
      now,
    }),
    true,
  );
});

test("unknown and disabled advertiser selections fail closed", () => {
  assert.throws(() => resolveAwinAdvertiser("unknown"), /Unknown Awin advertiser/);
  assert.throws(
    () => resolveAwinAdvertiser("disabled-test", [disabledAdvertiser]),
    /imports are disabled/,
  );
});

test("new expansion advertisers remain terms-gated with verified feed identities", () => {
  const fantastic = findAwinAdvertiserById("126623");
  const tidewe = findAwinAdvertiserById("78182");
  const grabo = findAwinAdvertiserById("129497");

  assert.equal(fantastic?.matchingPolicy, "fantastic-tees-interest-apparel");
  assert.equal(fantastic?.importEnabled, false);
  assert.deepEqual(fantastic?.feed, { format: "enhanced-jsonl" });
  assert.equal(tidewe?.matchingPolicy, "tidewe-outdoors");
  assert.equal(tidewe?.importEnabled, false);
  assert.equal(grabo?.matchingPolicy, "grabo-tools");
  assert.equal(grabo?.importEnabled, false);
  assert.deepEqual(grabo?.feeds?.map((feed) => feed.feedId), ["118332", "118395"]);
  assert.equal(
    getImportEnabledAwinAdvertisers().some((advertiser) =>
      ["126623", "78182", "129497"].includes(advertiser.advertiserId)),
    false,
  );
});

test("import contexts must match the selected advertiser and locale", () => {
  const advertiser = resolveAwinAdvertiser();
  const context = createAwinImportContext("publisher-1", advertiser);

  assert.deepEqual(context, {
    provider: AWIN_PROVIDER,
    publisherId: "publisher-1",
    advertiserId: "89509",
    locale: "en_US",
  });
  assert.throws(
    () =>
      assertAwinImportContext(
        { ...context, advertiserId: "99902" },
        [advertiser],
      ),
    /Unknown Awin advertiser/,
  );
  assert.throws(
    () =>
      assertAwinImportContext(
        { ...context, advertiserId: disabledAdvertiser.advertiserId },
        [disabledAdvertiser],
      ),
    /imports are disabled/,
  );
});
