import type { SupabaseClient } from "@supabase/supabase-js";
import { isAdminUser } from "../adminAuth";
import type { Recipient, RecipientDirectory } from "./worker";

/** Looks up a recipient's address at send time only; addresses are never stored by the worker. */
export class SupabaseRecipientDirectory implements RecipientDirectory {
  constructor(
    private readonly db: SupabaseClient,
    private readonly adminList: string | undefined = process.env.GIFTPERCH_ADMIN_EMAILS,
  ) {}

  async lookup(userId: string): Promise<Recipient | null> {
    const { data, error } = await this.db.auth.admin.getUserById(userId);
    if (error) {
      if (error.status === 404) return null;
      throw new Error(`recipient lookup failed (${error.status ?? "unknown"})`);
    }
    const user = data.user;
    if (!user?.email) return null;
    // Not in supabase-js's User type, but returned by the admin API.
    const bannedUntil = (user as { banned_until?: string | null }).banned_until;
    const banned = bannedUntil ? new Date(bannedUntil).getTime() > Date.now() : false;
    return {
      email: user.email,
      emailConfirmed: Boolean(user.email_confirmed_at) && !banned,
      isAdmin: isAdminUser(user, this.adminList),
    };
  }
}
