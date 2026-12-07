"use client";

import { useCallback, useEffect, useRef } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { releaseAvatarObject } from "@/lib/avatarStorage";

/**
 * Tidies up avatar files an editor no longer uses. Remember every photo the
 * editor started with or uploaded via `track`; `flush` (after a save, and
 * automatically when the editor closes) removes the ones none of the user's
 * profiles reference anymore. The reference check in `releaseAvatarObject`
 * keeps the photo that was actually saved.
 */
export function useAvatarCleanup(supabase: SupabaseClient, userId: string | null | undefined) {
  const candidates = useRef<Set<string>>(new Set());

  const track = useCallback((url: string | null | undefined) => {
    if (url) candidates.current.add(url);
  }, []);

  const flush = useCallback(() => {
    if (!userId) return;
    const urls = [...candidates.current];
    candidates.current.clear();
    for (const url of urls) void releaseAvatarObject(supabase, userId, url);
  }, [supabase, userId]);

  useEffect(() => () => flush(), [flush]);

  return { track, flush };
}
