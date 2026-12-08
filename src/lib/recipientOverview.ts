import type { SupabaseClient } from "@supabase/supabase-js";
import { localIsoDate, nextOccurrence, occasionLabel, occasionSources } from "./occasions/occurrences";

export type OverviewRecipient = {
  id: string;
  name: string;
  relationship: string | null;
  pet_type: string | null;
  notes: string | null;
  birthday: string | null;
  annual_budget: number | null;
  gift_budget_min: number | null;
  gift_budget_max: number | null;
  created_at: string;
  updated_at: string;
};

export type RecipientOccasion = {
  id: string;
  recipient_id: string;
  label: string | null;
  event_date: string | null;
  event_type: string | null;
  occurs_every_year: boolean | null;
};
export type NextRecipientOccasion = {
  date: Date;
  label: string;
  recipientId: string;
};
export type RecipientSort = "newest" | "updated" | "name" | "occasion";

// Upcoming occasions per recipient, from the shared occurrence rules (src/lib/occasions/occurrences.ts):
// birthdays and explicitly annual events recur, one-off past dates don't, and the same occasion
// entered twice appears once. "Today" is the browser's local day. Global holidays aren't recipient dates.
export function recipientOccasions(
  recipients: ReadonlyArray<OverviewRecipient>,
  events: ReadonlyArray<RecipientOccasion>,
  now = new Date(),
): NextRecipientOccasion[] {
  const today = localIsoDate(now);
  const result: NextRecipientOccasion[] = [];
  for (const source of occasionSources(recipients, events)) {
    const next = nextOccurrence(source, today);
    if (next) {
      const [year, month, day] = next.split("-").map(Number);
      result.push({ recipientId: source.recipientId, date: new Date(year, month - 1, day), label: occasionLabel(source) });
    }
  }
  return result.sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function filterAndSortRecipients<T extends OverviewRecipient>(
  recipients: ReadonlyArray<T>,
  search: string,
  sort: RecipientSort,
  occasions: ReadonlyArray<NextRecipientOccasion>,
): T[] {
  const term = search.trim().toLowerCase();
  const next = new Map<string, number>();
  for (const occasion of occasions)
    if (!next.has(occasion.recipientId))
      next.set(occasion.recipientId, occasion.date.getTime());
  return recipients
    .filter((recipient) =>
      [recipient.name, recipient.relationship, recipient.pet_type].some(
        (value) => value?.toLowerCase().includes(term),
      ),
    )
    .sort((a, b) => {
      if (sort === "name")
        return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
      if (sort === "occasion")
        return (
          (next.get(a.id) ?? Infinity) - (next.get(b.id) ?? Infinity) ||
          a.name.localeCompare(b.name)
        );
      const field = sort === "updated" ? "updated_at" : "created_at";
      return b[field].localeCompare(a[field]) || a.id.localeCompare(b.id);
    });
}

// One paginated user-scoped scan, not a request per recipient. Fetch only IDs,
// never the saved product snapshots. Pagination avoids PostgREST's row cap.
export async function fetchRecipientSavedCounts(
  supabase: SupabaseClient,
  userId: string,
) {
  if (!userId) throw new Error("A user is required to load saved gift counts.");
  const counts: Record<string, number> = {};
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("recipient_saved_gift_ideas")
      .select("id, recipient_id")
      .eq("user_id", userId)
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error("Unable to load saved gift counts.");
    for (const row of data ?? [])
      counts[row.recipient_id] = (counts[row.recipient_id] ?? 0) + 1;
    if (!data || data.length < pageSize) return counts;
  }
}
