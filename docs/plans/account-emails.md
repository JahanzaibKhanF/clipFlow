# Plan: "forgot password" and confirming the email address

Status: plan only, no code. Nothing here is built.

## Why
- Somebody who forgets the password cannot get back in, unless the account has the same address as a Google account.
- An address is never proven at sign-up. Somebody can register another person's address first. When that person later uses
  "Continue with Google", both use the same account.

## What the owner decides first
1. **Email service.** ClipFlow has none. It needs an account at a provider with a free plan, a domain that can send, and one
   new secret key. Compare current free limits before choosing. A plain HTTP API is enough, no new package.
2. **What an unconfirmed account may do.** Suggestion: everything, with a small reminder. Never lock out existing users.

## Database (only adds)
- `users.email_verified_at` (time, empty = not confirmed). Accounts that signed in with Google count as confirmed at their next Google sign-in.
- `account_tokens`: hash of the token, user, purpose (`reset` or `confirm`), the address it was sent to, end time, used time.
  Only the hash is stored, as for sessions.
- A new SQL file in `db/`, the same statements in `db/schema.sql`.

## Forgot password
1. A link "Forgot password?" in the sign-in window asks for the address.
2. The answer is always "If there is an account, we sent an email", also in the same time, so nobody learns who has an account.
3. The email has a link with a random token (32 bytes), valid for 30 minutes and once. A new request ends older links.
4. The page asks for a new password. The token is used only when the form is sent: mail scanners open links by themselves.
5. Saving the password ends all sessions of the account, confirms the address, and sends "Your password was changed".
6. Accounts with Google only: the email says so, and the link may set a first password.

## Confirming the address
1. Signing up works at once and sends a link, valid for 24 hours. A page with one button confirms it.
2. Until then a small reminder with "Send again".
3. **Google meets an unconfirmed password account:** Google has proven the address, the password has not. Then the old password
   is removed and its sessions are ended, and the owner can set a new one by email. This closes the gap described above.
   Projects made in that account stay there. Decide whether to say so on screen.

## Protection
- Limit requests per address and per account with the counters of `src/lib/loginLimit.ts` (for example 3 an hour per account).
- The link uses the fixed site address from the settings, never the "Host" header of the request.
- The token stays out of logs, and the page sends no "Referer".
- If the email service is down: a clear message for the user, a log line without the address, and sign-in goes on working.

## Order, each step with tests
1. SQL file, tokens, and an email sender that only writes to the log when no key is set.
2. Forgot password: two routes, one page, the link in the sign-in window.
3. Confirming: one route, one page, the reminder.
4. The Google rule. Last, because it changes existing accounts.

Tests run on the fake database with a fake email service: expired, used and changed tokens, two clicks at once, unknown
address, too many requests, sessions ended after a reset, Google on an unconfirmed account. By hand: one real email of each kind,
also the spam folder and a phone.
