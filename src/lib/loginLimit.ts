import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { sql } from "./db";

/**
 * Limits password guessing for user and admin sign-in. The counts are in the database, so they hold across
 * restarts and for several servers or serverless functions at once.
 *
 * Every attempt is counted BEFORE the password is checked, in one atomic statement: many guesses sent at the same
 * moment cannot slip through. A correct password gives its attempt back, so normal sign-ins never add up.
 */
const MINUTE = 60;
export const LOGIN_LIMITS = {
  /** One account from one address. Small, and it does not lock the owner out elsewhere. */
  pair: { max: 5, seconds: 15 * MINUTE },
  /** One address, over all accounts. */
  address: { max: 30, seconds: 15 * MINUTE },
  /** One account from anywhere, against guessing from many addresses. */
  account: { max: 20, seconds: 60 * MINUTE },
};

/**
 * The address of the visitor. Netlify sets the first header itself. In "x-forwarded-for" only the last entry comes from
 * the nearest proxy; the ones before it can be made up by the visitor.
 */
export function clientAddress(headers: Headers): string {
  return headers.get("x-nf-client-connection-ip")?.trim() || headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
}

// Addresses and emails are stored as hashes only.
const keyOf = (...parts: string[]) => crypto.createHmac("sha256", process.env.JWT_SECRET ?? "clipflow").update(JSON.stringify(parts)).digest("hex");

export interface LoginAttempt {
  /** The answer to send when there were too many attempts, otherwise null. */
  blocked: NextResponse | null;
  /** The password was right: this attempt does not count. */
  succeeded(): Promise<void>;
}

export async function startLoginAttempt(req: NextRequest, account: string): Promise<LoginAttempt> {
  const address = clientAddress(req.headers);
  // In this order, so that a blocked address does not use up the attempts of the account.
  const counters = [
    { key: keyOf("pair", account, address), ...LOGIN_LIMITS.pair },
    { key: keyOf("address", address), ...LOGIN_LIMITS.address },
    { key: keyOf("account", account), ...LOGIN_LIMITS.account },
  ];
  const [pair, ...shared] = counters;

  for (const { key, max, seconds } of counters) {
    const [row] = await sql`
      INSERT INTO login_attempts (key, attempts, ends_at)
      VALUES (${key}, 1, now() + make_interval(secs => ${seconds}))
      ON CONFLICT (key) DO UPDATE SET
        attempts = CASE WHEN login_attempts.ends_at <= now() THEN 1 ELSE login_attempts.attempts + 1 END,
        ends_at  = CASE WHEN login_attempts.ends_at <= now() THEN excluded.ends_at ELSE login_attempts.ends_at END
      RETURNING attempts, ceil(extract(epoch FROM ends_at - now()))::int AS wait
    `;
    if (row.attempts > max) {
      const wait = Math.max(1, Number(row.wait)), minutes = Math.ceil(wait / MINUTE);
      return {
        blocked: NextResponse.json(
          { error: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
          { status: 429, headers: { "Retry-After": String(wait) } },
        ),
        succeeded: async () => {},
      };
    }
  }

  return {
    blocked: null,
    succeeded: async () => {
      await sql`DELETE FROM login_attempts WHERE key = ${pair.key} OR ends_at <= now()`;
      await sql`UPDATE login_attempts SET attempts = greatest(attempts - 1, 0) WHERE key = ANY(${shared.map((c) => c.key)})`;
    },
  };
}
