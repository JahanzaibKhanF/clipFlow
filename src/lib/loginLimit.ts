import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { isTableUnavailable, sql } from "./db";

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

// Without the table, sign-in must still work. The attempts are then counted in the memory of this server only: weaker,
// because every server and every restart begins at zero, but not open.
const memory = new Map<string, { attempts: number; endsAt: number }>();
let warnedAt = 0;
function useMemoryAfter(err: unknown) {
  if (!isTableUnavailable(err)) throw err;
  if (Date.now() - warnedAt < 60_000) return;
  warnedAt = Date.now();
  console.warn("[loginLimit] WARNING: the table login_attempts is missing or cannot be used. Sign-in works, but wrong passwords are only limited per server. Run db/2026-12-29-additions.sql in the database.");
}

/** Counts one attempt. Returns how many there are, and the seconds until they are forgotten. */
async function count(key: string, seconds: number): Promise<{ attempts: number; wait: number }> {
  try {
    const [row] = await sql`
      INSERT INTO login_attempts (key, attempts, ends_at)
      VALUES (${key}, 1, now() + make_interval(secs => ${seconds}))
      ON CONFLICT (key) DO UPDATE SET
        attempts = CASE WHEN login_attempts.ends_at <= now() THEN 1 ELSE login_attempts.attempts + 1 END,
        ends_at  = CASE WHEN login_attempts.ends_at <= now() THEN excluded.ends_at ELSE login_attempts.ends_at END
      RETURNING attempts, ceil(extract(epoch FROM ends_at - now()))::int AS wait
    `;
    return { attempts: row.attempts, wait: Number(row.wait) };
  } catch (err) {
    useMemoryAfter(err);
    const now = Date.now();
    if (memory.size > 10_000) memory.forEach((v, k) => { if (v.endsAt <= now) memory.delete(k); });
    let entry = memory.get(key);
    if (!entry || entry.endsAt <= now) memory.set(key, entry = { attempts: 0, endsAt: now + seconds * 1000 });
    return { attempts: ++entry.attempts, wait: Math.ceil((entry.endsAt - now) / 1000) };
  }
}

async function giveBack(pairKey: string, sharedKeys: string[]) {
  try {
    await sql`DELETE FROM login_attempts WHERE key = ${pairKey} OR ends_at <= now()`;
    await sql`UPDATE login_attempts SET attempts = greatest(attempts - 1, 0) WHERE key = ANY(${sharedKeys})`;
  } catch (err) {
    useMemoryAfter(err);
    memory.delete(pairKey);
    for (const key of sharedKeys) { const entry = memory.get(key); if (entry) entry.attempts = Math.max(0, entry.attempts - 1); }
  }
}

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
    const row = await count(key, seconds);
    if (row.attempts > max) {
      const wait = Math.max(1, row.wait), minutes = Math.ceil(wait / MINUTE);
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
      await giveBack(pair.key, shared.map((c) => c.key));
    },
  };
}
