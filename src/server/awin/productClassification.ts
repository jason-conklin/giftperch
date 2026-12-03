export const PRODUCT_CLASSIFICATION_VERSION = 3;

export const PRODUCT_PRIMARY_CATEGORIES = [
  "personalized_gifts",
  "home_kitchen",
  "jewelry_accessories",
  "flowers_romantic",
  "pets",
  "sports_outdoors",
  "hobbies_entertainment",
  "tech_gadgets",
  "beauty_wellness",
  "clothing_accessories",
  "kids_baby",
  "other",
] as const;

export type ProductPrimaryCategory =
  (typeof PRODUCT_PRIMARY_CATEGORIES)[number];

export const PRODUCT_FACETS = [
  "personalized",
  "engraved",
  "photo_gift",
  "drinkware",
  "kitchen_tool",
  "home_decor",
  "bedding",
  "necklace",
  "bracelet",
  "ring",
  "earrings",
  "preserved_rose",
  "bouquet",
  "romantic",
  "pet_grooming",
  "fishing",
  "reel",
  "rod",
  "tackle",
  "camping",
  "gardening",
  "reading",
  "music",
  "gaming",
  "tech_accessory",
  "apparel",
  "baby",
  "anniversary",
  "valentines",
  "wedding",
  "mothers_day",
  "memorial",
  "cycling",
  "model_building",
  "display_accessory",
  "makeup",
  "skincare",
  "eye_makeup",
  "lip_makeup",
  "brow_makeup",
  "beauty_tool",
  "beauty_gift_set",
  "beauty_organizer",
  "coffee",
  "espresso",
  "coffee_grinder",
  "coffee_accessory",
  "kitchen_appliance",
  "baking",
  "novelty_apparel",
  "humor",
  "occupation",
  "religious",
  "patriotic",
  "political",
  "hunting",
  "outdoor_apparel",
  "waders",
  "heated_clothing",
  "footwear",
  "diy",
  "woodworking",
  "power_tool",
  "tool_accessory",
  "replacement_part",
] as const;

export type ProductFacet = (typeof PRODUCT_FACETS)[number];
export type ClassificationEvidenceSource =
  | "title"
  | "merchant_category"
  | "description";
export type ClassificationConfidence = "high" | "medium" | "low";

export type ProductClassificationEvidence = {
  facet: ProductFacet | ProductPrimaryCategory;
  source: ClassificationEvidenceSource;
  matchedTerms: string[];
  weight: number;
};

export type ProductClassification = {
  primaryCategory: ProductPrimaryCategory;
  facets: ProductFacet[];
  classificationVersion: typeof PRODUCT_CLASSIFICATION_VERSION;
  confidence: ClassificationConfidence;
  evidence: ProductClassificationEvidence[];
};

export type ProductClassificationInput = {
  title: string;
  description?: string | null;
  rawMerchantCategory?: string | null;
  advertiserId?: string | null;
  merchantName?: string | null;
};

type Rule = {
  facet: ProductFacet;
  category: ProductPrimaryCategory;
  pattern: RegExp;
  weight: number;
};

const TITLE_RULES: readonly Rule[] = [
  { facet: "preserved_rose", category: "flowers_romantic", pattern: /\b(?:preserved|enchanted|dipped|trimmed)\s+roses?\b|\broses?\s+in\s+(?:glass|museum|shadow)\s+(?:dome|box|case)\b/i, weight: 8 },
  { facet: "preserved_rose", category: "flowers_romantic", pattern: /\b(?:gold|silver|platinum|24k)\b[^\n]{0,48}\b(?:dipped|trimmed)\b[^\n]{0,48}\brose\b/i, weight: 8 },
  { facet: "bouquet", category: "flowers_romantic", pattern: /\b(?:bouquet|flower arrangement|floral arrangement)\b/i, weight: 7 },
  { facet: "necklace", category: "jewelry_accessories", pattern: /\bnecklace\b/i, weight: 8 },
  { facet: "necklace", category: "jewelry_accessories", pattern: /\b(?:gold|silver|platinum)\b[^\n]{0,24}\bchain\b/i, weight: 7 },
  { facet: "bracelet", category: "jewelry_accessories", pattern: /\bbracelet\b|\bbangle\b/i, weight: 8 },
  { facet: "ring", category: "jewelry_accessories", pattern: /\bring\b/i, weight: 8 },
  { facet: "ring", category: "jewelry_accessories", pattern: /\beternity band\b/i, weight: 7 },
  { facet: "earrings", category: "jewelry_accessories", pattern: /\bearrings?\b|\bhoops?\b/i, weight: 8 },
  { facet: "reel", category: "sports_outdoors", pattern: /\b(?:fishing|spinning|baitcasting|ice)\s+reels?\b/i, weight: 8 },
  { facet: "rod", category: "sports_outdoors", pattern: /\b(?:fishing|casting|spinning|catfish)\s+rods?\b/i, weight: 8 },
  { facet: "fishing", category: "sports_outdoors", pattern: /\bfishing\b/i, weight: 5 },
  { facet: "tackle", category: "sports_outdoors", pattern: /\b(?:tackle|lures?|bait)\b/i, weight: 7 },
  { facet: "fishing", category: "sports_outdoors", pattern: /\bfish lip gripper\b/i, weight: 7 },
  { facet: "cycling", category: "sports_outdoors", pattern: /\b(?:bicycle|bike|cycling|cyclist|e-?bike|mtb|road bike)\b/i, weight: 8 },
  { facet: "cycling", category: "sports_outdoors", pattern: /\b(?:bike|bicycle)\s+(?:helmet|pump|lock|rack|bag|light|mount|jersey|gloves?)\b/i, weight: 8 },
  { facet: "pet_grooming", category: "pets", pattern: /\b(?:pet|dog|cat)\s+(?:grooming|brush|comb|deshedding)\b/i, weight: 8 },
  { facet: "photo_gift", category: "pets", pattern: /\b(?:custom\s+)?pet\s+(?:portrait|poster|canvas)\b/i, weight: 8 },
  { facet: "drinkware", category: "home_kitchen", pattern: /\b(?:mug|tumbler|travel cup|water bottle)\b/i, weight: 7 },
  { facet: "kitchen_tool", category: "home_kitchen", pattern: /\b(?:kitchen|chef|cookware|cutlery|skillet|knife)\b/i, weight: 7 },
  { facet: "home_decor", category: "home_kitchen", pattern: /\b(?:home decor|wall art|throw pillow|cushion|planter)\b/i, weight: 7 },
  { facet: "home_decor", category: "home_kitchen", pattern: /\b(?:ergonomic\s+)?(?:office\s+)?chairs?|standing desks?|sit[- ]stand desks?|monitor arms?\b/i, weight: 8 },
  { facet: "bedding", category: "home_kitchen", pattern: /\b(?:blanket|duvet|bedding|weighted blanket)\b/i, weight: 7 },
  { facet: "bedding", category: "home_kitchen", pattern: /\bpillowcases?\b/i, weight: 7 },
  { facet: "gardening", category: "hobbies_entertainment", pattern: /\b(?:garden|gardening|planter|planting)\b/i, weight: 7 },
  { facet: "reading", category: "hobbies_entertainment", pattern: /\b(?:book|bookmark|bookend)\b/i, weight: 7 },
  { facet: "music", category: "hobbies_entertainment", pattern: /\b(?:kalimba|guitar|turntable|vinyl|musical instrument)\b/i, weight: 7 },
  { facet: "gaming", category: "hobbies_entertainment", pattern: /\b(?:gaming|gamer|game controller)\b/i, weight: 7 },
  { facet: "gaming", category: "hobbies_entertainment", pattern: /\b(?:jigsaw|mechanical)\s+puzzles?\b|\bpuzzles?\b/i, weight: 7 },
  { facet: "model_building", category: "hobbies_entertainment", pattern: /\b(?:model building|model making|building blocks?|interlocking blocks?|lego(?:-compatible)?|technic)\b/i, weight: 8 },
  { facet: "display_accessory", category: "hobbies_entertainment", pattern: /\b(?:display frame|display case|display stand|wall display|acrylic display)\b/i, weight: 8 },
  { facet: "eye_makeup", category: "beauty_wellness", pattern: /\b(?:mascara|eye\s*liner|eye\s*shadow|eyeshadow|eye primer|lash(?:es)?|eye palette)\b/i, weight: 8 },
  { facet: "lip_makeup", category: "beauty_wellness", pattern: /\b(?:lipstick|lip liner|lip gloss|lip balm|lip tint|lip oil|lip treatment)\b/i, weight: 8 },
  { facet: "brow_makeup", category: "beauty_wellness", pattern: /\b(?:brow|eyebrow)\s*(?:pencil|powder|gel|pen|pomade|wax|kit|brush)?\b/i, weight: 8 },
  { facet: "makeup", category: "beauty_wellness", pattern: /\b(?:makeup|cosmetics?|foundation|concealer|blush|bronzer|highlighter|face powder|primer)\b/i, weight: 7 },
  { facet: "skincare", category: "beauty_wellness", pattern: /\b(?:skin\s*care|skincare|cleanser|moisturi[sz]er|serum|face mask|eye cream|sunscreen)\b/i, weight: 7 },
  { facet: "beauty_tool", category: "beauty_wellness", pattern: /\b(?:makeup|cosmetic|beauty)\s+(?:brush|sponge|applicator|mirror|tool)|\b(?:lash curler|tweezers?)\b/i, weight: 8 },
  { facet: "beauty_gift_set", category: "beauty_wellness", pattern: /\b(?:makeup|cosmetic|beauty|skincare)\s+(?:gift\s+)?(?:set|kit|collection|bundle)|\b(?:gift\s+set|discovery\s+set)\b/i, weight: 8 },
  { facet: "beauty_organizer", category: "beauty_wellness", pattern: /\b(?:makeup|cosmetic|beauty)\s+(?:bag|case|organizer|holder|storage)\b/i, weight: 8 },
  { facet: "espresso", category: "home_kitchen", pattern: /\b(?:portable\s+)?espresso\s+(?:machine|maker)|\bespresso\b/i, weight: 8 },
  { facet: "coffee_grinder", category: "home_kitchen", pattern: /\bcoffee\s+grinder|\bburr\s+grinder\b/i, weight: 8 },
  { facet: "coffee", category: "home_kitchen", pattern: /\b(?:coffee\s+(?:maker|machine|beans?|grounds?|capsules?|pods?|roast)|pour[- ]over|cold\s+brew)\b/i, weight: 7 },
  { facet: "coffee_accessory", category: "home_kitchen", pattern: /\b(?:milk\s+frother|coffee\s+(?:scale|scoop|spoon|tamper|filter|accessor(?:y|ies))|portafilter|knock\s+box)\b/i, weight: 7 },
  { facet: "kitchen_appliance", category: "home_kitchen", pattern: /\b(?:slow cooker|waffle (?:iron|maker)|toaster|electric kettle|popcorn maker|donut maker|cupcake maker|sandwich maker|food processor|blender|mixer|air fryer|griddle)\b/i, weight: 8 },
  { facet: "baking", category: "home_kitchen", pattern: /\b(?:baking|bakeware|cake decorating|cupcake|donut|waffle)\b/i, weight: 7 },
  { facet: "tech_accessory", category: "tech_gadgets", pattern: /\b(?:airpods?|earphone case|phone case|charging)\b/i, weight: 7 },
  { facet: "apparel", category: "clothing_accessories", pattern: /\b(?:t-?shirt|hoodie|swimsuit|bikini|slippers?|shoes?)\b/i, weight: 7 },
  { facet: "novelty_apparel", category: "clothing_accessories", pattern: /\b(?:graphic|novelty|funny|humou?ro?us)\s+(?:t-?shirts?|tees?|hoodies?)\b|\b(?:t-?shirts?|tees?)\s+(?:for|about)\s+(?:a|an|the)?\s*[a-z]/i, weight: 8 },
  { facet: "humor", category: "clothing_accessories", pattern: /\b(?:funny|humou?r|sarcastic|joke|pun)\b/i, weight: 5 },
  { facet: "occupation", category: "clothing_accessories", pattern: /\b(?:accountant|carpenter|chef|coder|developer|doctor|electrician|engineer|firefighter|mechanic|nurse|plumber|programmer|teacher|welder)\b/i, weight: 5 },
  { facet: "religious", category: "clothing_accessories", pattern: /\b(?:bible|biblical|christian|christ|church|faith|god|jesus|prayer|scripture)\b/i, weight: 6 },
  { facet: "patriotic", category: "clothing_accessories", pattern: /\b(?:america|american|patriot|patriotic|usa|u\.s\.a\.|stars and stripes)\b/i, weight: 6 },
  { facet: "political", category: "clothing_accessories", pattern: /\b(?:democrat|republican|election|political|politics|president|maga)\b/i, weight: 6 },
  { facet: "waders", category: "sports_outdoors", pattern: /\bwaders?\b/i, weight: 8 },
  { facet: "hunting", category: "sports_outdoors", pattern: /\b(?:hunt|hunter|hunting|deer|waterfowl|turkey)\b/i, weight: 7 },
  { facet: "heated_clothing", category: "clothing_accessories", pattern: /\bheated\s+(?:jacket|vest|coat|hoodie|gloves?|socks?|apparel|clothing)\b/i, weight: 8 },
  { facet: "outdoor_apparel", category: "clothing_accessories", pattern: /\b(?:outdoor|hunting|fishing|waterproof)\s+(?:apparel|clothing|jacket|coat|pants|trousers|suit|vest)\b/i, weight: 7 },
  { facet: "footwear", category: "clothing_accessories", pattern: /\b(?:boots?|footwear|shoes?)\b/i, weight: 7 },
  { facet: "woodworking", category: "hobbies_entertainment", pattern: /\b(?:carpentry|woodworker|woodworking)\b/i, weight: 8 },
  { facet: "power_tool", category: "hobbies_entertainment", pattern: /\b(?:power\s+tools?|cordless\s+(?:drill|driver|saw)|drill|impact driver|vacuum lifter|grabo)\b/i, weight: 8 },
  { facet: "diy", category: "hobbies_entertainment", pattern: /\b(?:diy|do[- ]it[- ]yourself|home improvement|handyman)\b/i, weight: 7 },
  { facet: "baby", category: "kids_baby", pattern: /\b(?:baby|infant|newborn|toddler)\b/i, weight: 7 },
  { facet: "personalized", category: "personalized_gifts", pattern: /\b(?:personalized|customi[sz]ed|custom)\b/i, weight: 5 },
  { facet: "engraved", category: "personalized_gifts", pattern: /\b(?:engraved|monogram|initial)\b/i, weight: 6 },
  { facet: "photo_gift", category: "personalized_gifts", pattern: /\b(?:photo|picture)\b/i, weight: 5 },
  { facet: "anniversary", category: "flowers_romantic", pattern: /\banniversary\b/i, weight: 4 },
  { facet: "valentines", category: "flowers_romantic", pattern: /\bvalentine(?:'s)?\b/i, weight: 4 },
  { facet: "wedding", category: "flowers_romantic", pattern: /\bwedding\b/i, weight: 4 },
  { facet: "mothers_day", category: "flowers_romantic", pattern: /\bmother(?:'s)? day\b/i, weight: 4 },
  { facet: "memorial", category: "other", pattern: /\b(?:memorial|remembrance)\b/i, weight: 4 },
];

const DESCRIPTION_RULES: readonly Rule[] = [
  { facet: "preserved_rose", category: "flowers_romantic", pattern: /\b(?:preserved|dipped|trimmed)\s+roses?\b/i, weight: 3 },
  { facet: "reel", category: "sports_outdoors", pattern: /\b(?:spinning|fishing|baitcasting)\s+reels?\b/i, weight: 3 },
  { facet: "rod", category: "sports_outdoors", pattern: /\b(?:spinning|fishing|casting)\s+rods?\b/i, weight: 3 },
  { facet: "pet_grooming", category: "pets", pattern: /\b(?:pet|dog|cat)\s+(?:grooming|brush|comb|deshedding)\b/i, weight: 3 },
  { facet: "engraved", category: "personalized_gifts", pattern: /\b(?:engraved|engraving|monogram)\b/i, weight: 2 },
];

const GIFTLAB_CATEGORY_RULES: Readonly<Record<string, readonly [ProductPrimaryCategory, ProductFacet][]>> = {
  "baby/infant": [["kids_baby", "baby"]],
  "bed/bath": [["home_kitchen", "bedding"]],
  garden: [["hobbies_entertainment", "gardening"]],
  jewelry: [["jewelry_accessories", "personalized"]],
  kitchen: [["home_kitchen", "kitchen_tool"]],
  "music instruments": [["hobbies_entertainment", "music"]],
  "outdoors/camping": [["sports_outdoors", "camping"]],
  pets: [["pets", "pet_grooming"]],
  personalized: [["personalized_gifts", "personalized"]],
  "t-shirts": [["clothing_accessories", "apparel"]],
  athletic: [["sports_outdoors", "apparel"]],
  cycling: [["sports_outdoors", "apparel"]],
  mens: [["clothing_accessories", "apparel"]],
  womens: [["clothing_accessories", "apparel"]],
  footware: [["clothing_accessories", "apparel"]],
  swimming: [["clothing_accessories", "apparel"]],
};

const MERCHANT_CATEGORY_RULES: readonly Rule[] = [
  { facet: "makeup", category: "beauty_wellness", pattern: /\b(?:cosmetics|make-?up|face makeup)\b/i, weight: 5 },
  { facet: "eye_makeup", category: "beauty_wellness", pattern: /\b(?:eye make-?up|eye shadow|eyeliner|mascara)\b/i, weight: 6 },
  { facet: "lip_makeup", category: "beauty_wellness", pattern: /\b(?:lip makeup|lipstick|lip liner|lip balm)\b/i, weight: 6 },
  { facet: "brow_makeup", category: "beauty_wellness", pattern: /\b(?:eyebrow|brow)\b/i, weight: 6 },
  { facet: "skincare", category: "beauty_wellness", pattern: /\bskincare\b/i, weight: 5 },
  { facet: "espresso", category: "home_kitchen", pattern: /\bespresso machines?\b/i, weight: 6 },
  { facet: "coffee", category: "home_kitchen", pattern: /\bcoffee(?: makers?|$)|\bbeverages\s*>\s*coffee\b/i, weight: 5 },
  { facet: "coffee_accessory", category: "home_kitchen", pattern: /\bcoffee maker & espresso machine accessories\b|\bmilk frothers?\b/i, weight: 5 },
  { facet: "kitchen_appliance", category: "home_kitchen", pattern: /\bkitchen appliances?\b/i, weight: 5 },
  { facet: "baking", category: "home_kitchen", pattern: /\b(?:bakeware|cake decorating|waffle irons?)\b/i, weight: 5 },
];

function normalizedText(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function extractStoredSourceCategory(
  description: string | null | undefined,
): string | null {
  const match = normalizedText(description).match(/^Category:\s*([^\.\r\n]+)\.(?:\s|$)/i);
  return match?.[1]?.trim() || null;
}

function matchedTerms(value: string, pattern: RegExp): string[] {
  const flags = pattern.flags.replace("g", "") + "g";
  return [...value.matchAll(new RegExp(pattern.source, flags))]
    .map((match) => match[0].toLowerCase())
    .filter((term, index, terms) => terms.indexOf(term) === index);
}

export function classifyAffiliateProduct(
  input: ProductClassificationInput,
): ProductClassification {
  const title = normalizedText(input.title);
  const description = normalizedText(input.description);
  const rawCategory = normalizedText(input.rawMerchantCategory);
  const evidence: ProductClassificationEvidence[] = [];
  const facets = new Set<ProductFacet>();
  const categoryScores = new Map<ProductPrimaryCategory, number>();

  const addEvidence = (
    facet: ProductFacet,
    category: ProductPrimaryCategory,
    source: ClassificationEvidenceSource,
    terms: string[],
    weight: number,
  ) => {
    facets.add(facet);
    evidence.push({ facet, source, matchedTerms: terms, weight });
    categoryScores.set(category, (categoryScores.get(category) ?? 0) + weight);
  };

  for (const rule of TITLE_RULES) {
    const terms = matchedTerms(title, rule.pattern);
    if (terms.length > 0) {
      addEvidence(rule.facet, rule.category, "title", terms, rule.weight);
    }
  }

  for (const rule of DESCRIPTION_RULES) {
    const terms = matchedTerms(description, rule.pattern);
    if (terms.length > 0) {
      addEvidence(rule.facet, rule.category, "description", terms, rule.weight);
    }
  }

  for (const rule of MERCHANT_CATEGORY_RULES) {
    const terms = matchedTerms(rawCategory, rule.pattern);
    if (terms.length > 0) {
      addEvidence(rule.facet, rule.category, "merchant_category", terms, rule.weight);
    }
  }

  if (input.advertiserId?.trim() === "95201") {
    for (const [category, facet] of GIFTLAB_CATEGORY_RULES[rawCategory.toLowerCase()] ?? []) {
      addEvidence(facet, category, "merchant_category", [rawCategory], 3);
    }
  }

  if (input.advertiserId?.trim() === "126623" && /\b(?:apparel|shirts?|t-?shirts?|tops?|hoodies?)\b/i.test(`${rawCategory} ${title}`)) {
    addEvidence("apparel", "clothing_accessories", "merchant_category", [rawCategory || "apparel"], 7);
    addEvidence("novelty_apparel", "clothing_accessories", "merchant_category", [rawCategory || "apparel"], 6);
  }
  if (input.advertiserId?.trim() === "78182") {
    if (/\bwaders?\b/i.test(`${rawCategory} ${title}`)) {
      addEvidence("waders", "sports_outdoors", "merchant_category", [rawCategory || "waders"], 8);
    }
    if (/\b(?:hunting|outdoor|waterproof)\b/i.test(`${rawCategory} ${title}`)) {
      addEvidence("outdoor_apparel", "clothing_accessories", "merchant_category", [rawCategory || "outdoor"], 5);
    }
  }
  if (input.advertiserId?.trim() === "129497") {
    addEvidence("diy", "hobbies_entertainment", "merchant_category", [rawCategory || "tools"], 4);
    if (/\b(?:accessor(?:y|ies)|adapter|attachment|battery|charger|pad|plate|replacement|spare|part)\b/i.test(`${rawCategory} ${title}`)) {
      addEvidence("tool_accessory", "hobbies_entertainment", "merchant_category", [rawCategory || "tool accessory"], 6);
      if (/\b(?:replacement|spare|repair|part)\b/i.test(`${rawCategory} ${title}`)) {
        addEvidence("replacement_part", "hobbies_entertainment", "merchant_category", [rawCategory || "replacement part"], 7);
      }
    } else {
      addEvidence("power_tool", "hobbies_entertainment", "merchant_category", [rawCategory || "power tool"], 7);
    }
  }

  const primaryCategory = [...categoryScores.entries()]
    .sort(([leftCategory, leftScore], [rightCategory, rightScore]) =>
      rightScore - leftScore || leftCategory.localeCompare(rightCategory),
    )[0]?.[0] ?? "other";
  const strongestEvidence = Math.max(0, ...evidence.map((item) => item.weight));
  const confidence: ClassificationConfidence =
    strongestEvidence >= 7 ? "high" : strongestEvidence >= 4 ? "medium" : "low";

  return {
    primaryCategory,
    facets: [...facets].sort(),
    classificationVersion: PRODUCT_CLASSIFICATION_VERSION,
    confidence,
    evidence,
  };
}
