export type AwinRefreshResult = {
  advertiser: string;
  status: "succeeded" | "succeeded_with_warnings" | "failed";
  diagnostic?: string;
};

export async function runIsolatedAwinRefreshes<T>(options: {
  advertisers: readonly T[];
  refresh: (advertiser: T) => Promise<AwinRefreshResult>;
}): Promise<AwinRefreshResult[]> {
  const results: AwinRefreshResult[] = [];
  for (const advertiser of options.advertisers) {
    try {
      results.push(await options.refresh(advertiser));
    } catch (error) {
      results.push({
        advertiser: "unknown",
        status: "failed",
        diagnostic: error instanceof Error ? error.message : "Refresh failed",
      });
    }
  }
  return results;
}
