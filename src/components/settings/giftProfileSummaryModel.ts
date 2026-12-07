/** Interest chips shown in the Settings summary before the "+N more" indicator. */
export const SUMMARY_INTEREST_LIMIT = 6;

export function summarizeInterests(interests: ReadonlyArray<string>, limit = SUMMARY_INTEREST_LIMIT) {
  return {
    visible: interests.slice(0, limit),
    hidden: Math.max(0, interests.length - limit),
  };
}
