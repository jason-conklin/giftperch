import { AWIN_PROVIDER, type AwinImportContext } from "./types";

export type AwinMatchingPolicy =
  | "piscifun-fishing"
  | "fosi-audio"
  | "mosaic-comfort"
  | "imarku-kitchen"
  | "baby-shusher"
  | "mojo-fun"
  | "loomy-home"
  | "bonheur-jewelry"
  | "fan-ink"
  | "beyond-memories"
  | "love-is-a-rose"
  | "crown-and-paw-pets"
  | "sunaofe-office"
  | "nexbie-hobbies"
  | "promeed-bedding"
  | "brkox-model-display"
  | "magicshine-cycling"
  | "hula-daddy-coffee"
  | "coziwow-pets"
  | "giftlab-personalized"
  | "stila-beauty"
  | "billion-dollar-beauty"
  | "outin-coffee"
  | "select-brands-kitchen"
  | "standard";

export type AwinAdvertiserConfig = {
  key: string;
  advertiserId: string;
  displayName: string;
  locale: string;
  importEnabled: boolean;
  recommendationEnabled: boolean;
  requireVerifiedProductDestination?: boolean;
  destinationValidationMaxAgeHours?: number;
  destinationValidationHosts?: readonly string[];
  matchingPolicy: AwinMatchingPolicy;
  importSafeguards?: {
    minimumValidProducts?: number;
    minimumRetentionRatio?: number;
  };
  feed?: {
    format: "enhanced-jsonl" | "legacy-csv-gzip";
    feedId?: string;
    language?: string;
    currency?: string;
    imagePreference?: "aw-first" | "merchant-first";
  };
};

export const DEFAULT_AWIN_ADVERTISER_KEY = "piscifun";

export const AWIN_APPROVED_ADVERTISERS = [
  { advertiserId: "100833", displayName: "Promeed" },
  { advertiserId: "126623", displayName: "Fantastic Tees (US)" },
  { advertiserId: "90759", displayName: "BONHEUR JEWELRY" },
  { advertiserId: "117209", displayName: "Janet Howard" },
  { advertiserId: "130667", displayName: "marblefordecor" },
  { advertiserId: "57823", displayName: "Crown and Paw" },
  { advertiserId: "58007", displayName: "Yiwu Rock Sports Goods Co., Ltd." },
  { advertiserId: "111366", displayName: "Sparkle GmbH / Hey Happiness" },
  { advertiserId: "127139", displayName: "Vivid Customs Affiliate Program" },
  { advertiserId: "82455", displayName: "PortraitFlip LLC" },
  { advertiserId: "120101", displayName: "Alison US CA" },
  { advertiserId: "89509", displayName: "Piscifun" },
  { advertiserId: "130555", displayName: "Primeful" },
  { advertiserId: "125856", displayName: "Nexbie" },
  { advertiserId: "95201", displayName: "Giftlab" },
  { advertiserId: "96879", displayName: "LoveIsARose.com" },
  { advertiserId: "131404", displayName: "Chart Origin" },
  { advertiserId: "129093", displayName: "brkox" },
  { advertiserId: "78182", displayName: "TideWe" },
  { advertiserId: "129497", displayName: "GRABO" },
  { advertiserId: "122512", displayName: "Sunaofe US" },
  { advertiserId: "119085", displayName: "Smallable US" },
  { advertiserId: "122936", displayName: "Select Brands (US)" },
  { advertiserId: "116637", displayName: "Stila (US)" },
  { advertiserId: "36144", displayName: "OutIn" },
  { advertiserId: "22999", displayName: "Billion Dollar Beauty (US)" },
  { advertiserId: "24836", displayName: "Zupapa (US)" },
] as const;

const APPROVED_AWIN_ADVERTISER_IDS = new Set<string>(
  AWIN_APPROVED_ADVERTISERS.map((advertiser) => advertiser.advertiserId),
);

export function isApprovedAwinAdvertiserId(advertiserId: string): boolean {
  return APPROVED_AWIN_ADVERTISER_IDS.has(advertiserId.trim());
}

export function requiresVerifiedAwinProductDestination(
  advertiserId: string | null | undefined,
): boolean {
  if (!advertiserId) return false;
  return Boolean(
    findAwinAdvertiserById(advertiserId.trim())
      ?.requireVerifiedProductDestination,
  );
}

export function getAwinDestinationValidationMaxAgeHours(
  advertiserId: string | null | undefined,
): number | null {
  if (!advertiserId) return null;
  const advertiser = findAwinAdvertiserById(advertiserId.trim());
  return advertiser?.requireVerifiedProductDestination
    ? (advertiser.destinationValidationMaxAgeHours ?? 72)
    : null;
}

export function isAwinProductDestinationCurrent(options: {
  advertiserId: string | null | undefined;
  status: unknown;
  checkedAt: unknown;
  now?: number;
}): boolean {
  const maximumAgeHours = getAwinDestinationValidationMaxAgeHours(
    options.advertiserId,
  );
  if (maximumAgeHours === null) return true;

  const checkedAt =
    typeof options.checkedAt === "string"
      ? Date.parse(options.checkedAt)
      : Number.NaN;
  return (
    options.status === "valid" &&
    Number.isFinite(checkedAt) &&
    (options.now ?? Date.now()) - checkedAt <=
      maximumAgeHours * 60 * 60 * 1_000
  );
}

export function getConfiguredLegacyAwinFeedId(options: {
  advertiserId: string;
  locale: string;
}): string | null {
  const advertiser: AwinAdvertiserConfig | undefined = AWIN_ADVERTISERS.find(
    (candidate) =>
      candidate.advertiserId === options.advertiserId &&
      candidate.locale === options.locale,
  );
  if (advertiser?.feed?.format !== "legacy-csv-gzip") return null;

  const feedId = advertiser.feed.feedId?.trim();
  if (!feedId || !/^\d+$/.test(feedId)) {
    throw new Error(
      `Legacy Awin feed ID is invalid for ${advertiser.displayName}.`,
    );
  }
  return feedId;
}

export function getConfiguredLegacyAwinImagePreference(options: {
  advertiserId: string;
  locale: string;
}): "aw-first" | "merchant-first" {
  const advertiser: AwinAdvertiserConfig | undefined = AWIN_ADVERTISERS.find(
    (candidate) =>
      candidate.advertiserId === options.advertiserId &&
      candidate.locale === options.locale,
  );
  if (advertiser?.feed?.format !== "legacy-csv-gzip") return "aw-first";
  return advertiser.feed.imagePreference ?? "aw-first";
}

export function getConfiguredLegacyAwinCurrency(options: {
  advertiserId: string;
  locale: string;
}): string | null {
  const advertiser: AwinAdvertiserConfig | undefined = AWIN_ADVERTISERS.find(
    (candidate) =>
      candidate.advertiserId === options.advertiserId &&
      candidate.locale === options.locale,
  );
  if (advertiser?.feed?.format !== "legacy-csv-gzip") return null;
  const currency = advertiser.feed.currency?.trim().toUpperCase();
  return currency && /^[A-Z]{3}$/.test(currency) ? currency : null;
}

export const AWIN_ADVERTISERS = [
  {
    key: DEFAULT_AWIN_ADVERTISER_KEY,
    advertiserId: "89509",
    displayName: "Piscifun",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "piscifun-fishing",
  },
  {
    key: "fosi-audio",
    advertiserId: "119395",
    displayName: "Fosi Audio",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "fosi-audio",
    importSafeguards: {
      minimumValidProducts: 300,
    },
  },
  {
    key: "mosaic-weighted-blankets",
    advertiserId: "87403",
    displayName: "Mosaic Weighted Blankets",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "mosaic-comfort",
    importSafeguards: {
      minimumValidProducts: 600,
    },
  },
  {
    key: "imarku",
    advertiserId: "78080",
    displayName: "Imarku",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "imarku-kitchen",
    importSafeguards: {
      minimumValidProducts: 180,
    },
  },
  {
    key: "baby-shusher",
    advertiserId: "118079",
    displayName: "Baby Shusher",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "baby-shusher",
    importSafeguards: {
      minimumValidProducts: 20,
    },
  },
  {
    key: "mojo-fun",
    advertiserId: "122958",
    displayName: "Mojo Fun",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "mojo-fun",
    importSafeguards: {
      minimumValidProducts: 300,
    },
  },
  {
    key: "loomy-home",
    advertiserId: "90515",
    displayName: "LOOMY Home",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "loomy-home",
    importSafeguards: {
      minimumValidProducts: 1800,
    },
  },
  {
    key: "bonheur-jewelry",
    advertiserId: "90759",
    displayName: "BONHEUR JEWELRY",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "bonheur-jewelry",
    importSafeguards: {
      minimumValidProducts: 220,
    },
  },
  {
    key: "giftlab",
    advertiserId: "95201",
    displayName: "Giftlab",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    requireVerifiedProductDestination: true,
    destinationValidationMaxAgeHours: 72,
    destinationValidationHosts: ["giftlab.com"],
    matchingPolicy: "giftlab-personalized",
    importSafeguards: {
      minimumValidProducts: 2000,
    },
    feed: {
      format: "legacy-csv-gzip",
      feedId: "105668",
      language: "English",
      currency: "USD",
    },
  },
  {
    key: "love-is-a-rose",
    advertiserId: "96879",
    displayName: "LoveIsARose.com",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "love-is-a-rose",
    importSafeguards: {
      minimumValidProducts: 400,
    },
    feed: {
      format: "legacy-csv-gzip",
      feedId: "113072",
      language: "English",
      currency: "USD",
      imagePreference: "merchant-first",
    },
  },
  {
    key: "crown-and-paw",
    advertiserId: "57823",
    displayName: "Crown and Paw",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "crown-and-paw-pets",
    importSafeguards: {
      minimumValidProducts: 15_000,
    },
  },
  {
    key: "sunaofe-us",
    advertiserId: "122512",
    displayName: "Sunaofe US",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "sunaofe-office",
    importSafeguards: {
      minimumValidProducts: 100,
    },
  },
  {
    key: "nexbie",
    advertiserId: "125856",
    displayName: "Nexbie",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "nexbie-hobbies",
    importSafeguards: {
      minimumValidProducts: 60,
    },
  },
  {
    key: "promeed",
    advertiserId: "100833",
    displayName: "Promeed",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "promeed-bedding",
    importSafeguards: {
      minimumValidProducts: 600,
    },
  },
  {
    key: "brkox",
    advertiserId: "129093",
    displayName: "brkox",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "brkox-model-display",
    importSafeguards: {
      minimumValidProducts: 600,
      minimumRetentionRatio: 0.75,
    },
  },
  {
    key: "rockbros",
    advertiserId: "58007",
    displayName: "ROCKBROS",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "magicshine-cycling",
    importSafeguards: {
      minimumValidProducts: 6_000,
    },
  },
  {
    key: "stila",
    advertiserId: "116637",
    displayName: "Stila (US)",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "stila-beauty",
    importSafeguards: {
      minimumValidProducts: 220,
    },
  },
  {
    key: "outin",
    advertiserId: "36144",
    displayName: "OutIn",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "outin-coffee",
    importSafeguards: {
      minimumValidProducts: 150,
    },
  },
  {
    key: "select-brands",
    advertiserId: "122936",
    displayName: "Select Brands (US)",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "select-brands-kitchen",
    importSafeguards: {
      minimumValidProducts: 180,
    },
  },
  {
    key: "billion-dollar-beauty",
    advertiserId: "22999",
    displayName: "Billion Dollar Beauty (US)",
    locale: "en_US",
    importEnabled: true,
    recommendationEnabled: true,
    matchingPolicy: "billion-dollar-beauty",
    importSafeguards: {
      minimumValidProducts: 200,
    },
  },
  {
    key: "fan-ink",
    advertiserId: "103359",
    displayName: "Fan Ink",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "fan-ink",
    importSafeguards: {
      minimumValidProducts: 650,
    },
  },
  {
    key: "beyond-memories",
    advertiserId: "87175",
    displayName: "Beyond Memories",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "beyond-memories",
    importSafeguards: {
      minimumValidProducts: 700,
    },
  },
  {
    key: "magicshine",
    advertiserId: "107838",
    displayName: "Magicshine",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "magicshine-cycling",
    importSafeguards: {
      minimumValidProducts: 220,
    },
  },
  {
    key: "hula-daddy-kona-coffee",
    advertiserId: "122368",
    displayName: "Hula Daddy Kona Coffee",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "hula-daddy-coffee",
    importSafeguards: {
      minimumValidProducts: 30,
    },
  },
  {
    key: "coziwow",
    advertiserId: "121696",
    displayName: "Coziwow",
    locale: "en_US",
    importEnabled: false,
    recommendationEnabled: false,
    matchingPolicy: "coziwow-pets",
    importSafeguards: {
      minimumValidProducts: 190,
    },
  },
] as const satisfies readonly AwinAdvertiserConfig[];

export function resolveAwinAdvertiser(
  selection = DEFAULT_AWIN_ADVERTISER_KEY,
  registry: readonly AwinAdvertiserConfig[] = AWIN_ADVERTISERS,
): AwinAdvertiserConfig {
  const normalized = selection.trim().toLowerCase();
  const advertiser = registry.find(
    (candidate) =>
      candidate.key.toLowerCase() === normalized ||
      candidate.advertiserId === normalized,
  );
  if (!advertiser) {
    throw new Error(`Unknown Awin advertiser: ${selection || "(empty)"}.`);
  }
  if (!isApprovedAwinAdvertiserId(advertiser.advertiserId)) {
    throw new Error(`Awin advertiser is not approved: ${advertiser.displayName}.`);
  }
  if (!advertiser.importEnabled) {
    throw new Error(`Awin imports are disabled for ${advertiser.displayName}.`);
  }
  return advertiser;
}

export function findAwinAdvertiserById(
  advertiserId: string,
  registry: readonly AwinAdvertiserConfig[] = AWIN_ADVERTISERS,
): AwinAdvertiserConfig | null {
  const advertiser =
    registry.find((candidate) => candidate.advertiserId === advertiserId) ??
    null;
  return advertiser && isApprovedAwinAdvertiserId(advertiser.advertiserId)
    ? advertiser
    : null;
}

export function findRecommendationEnabledAwinAdvertiserById(
  advertiserId: string,
  registry: readonly AwinAdvertiserConfig[] = AWIN_ADVERTISERS,
): AwinAdvertiserConfig | null {
  const advertiser = registry.find(
    (candidate) => candidate.advertiserId === advertiserId,
  );
  return advertiser &&
    isApprovedAwinAdvertiserId(advertiser.advertiserId) &&
    advertiser.recommendationEnabled
    ? advertiser
    : null;
}

export function getImportEnabledAwinAdvertisers(): readonly AwinAdvertiserConfig[] {
  return AWIN_ADVERTISERS.filter(
    (advertiser) =>
      advertiser.importEnabled && isApprovedAwinAdvertiserId(advertiser.advertiserId),
  );
}

export function createAwinImportContext(
  publisherId: string,
  advertiser: AwinAdvertiserConfig,
): AwinImportContext {
  return {
    provider: AWIN_PROVIDER,
    publisherId,
    advertiserId: advertiser.advertiserId,
    locale: advertiser.locale,
  };
}

export function assertAwinImportContext(
  context: AwinImportContext,
  registry: readonly AwinAdvertiserConfig[] = AWIN_ADVERTISERS,
): AwinAdvertiserConfig {
  const configured = resolveAwinAdvertiser(context.advertiserId, registry);
  if (
    context.provider !== AWIN_PROVIDER ||
    context.locale !== configured.locale
  ) {
    throw new Error(
      `Awin import context does not match advertiser ${configured.displayName}.`,
    );
  }
  return configured;
}

export function snapshotSlug(advertiser: AwinAdvertiserConfig): string {
  return advertiser.key.replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
}
