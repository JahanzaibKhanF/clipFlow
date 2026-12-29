# Bug check of the editor (2026-12-29, branch `fix/editor-bugs`)

Accounts, projects, saving, media, export and browser storage, tested like a new user in real Chrome and read in the
code. The real database, Cloudinary, Google and the AI models were never used: the tests run the real API routes on a
throwaway in-memory Postgres, and every other outgoing request is recorded and answered with a fake
(`tests/support/`). Cost $0.

"File" is where the cause was, in the code before the fix (`d616e10`).

## Serious
| # | Bug and how to repeat it | File | State |
| --- | --- | --- | --- |
| 1 | A user could delete another user's background-removed cloud video: save a project that names its `publicId`, then remove it. | `app/api/projects/[id]/route.ts`, `collectBgPublicIds` | Fixed `da3b932` |
| 2 | Google sign-in accepted unverified addresses, and could open the wrong account when a Google account changed its address. | `app/api/auth/google/callback/route.ts` | Fixed `da3b932` |
| 3 | New project, keep editing during the first save: the saved copy was loaded over the newer edits (3 texts became 1). | `ClipFlowApp.tsx`, resume effect | Fixed `dc5dbfb` |
| 4 | Edit, then reload or close within 4 s: the edit was lost without a warning. | `useProjectAutosave.ts`, `beforeunload` | Fixed `dc5dbfb` |
| 5 | Edit while a slow save runs: "Saved" was shown although the edit was not saved. | `useProjectAutosave.ts`, `save` | Fixed `dc5dbfb` |
| 6 | Open a project and press Ctrl+Z: everything disappeared. Undo after relinking emptied the media. | `useAppContext.tsx`, history | Fixed `dc5dbfb` |
| 7 | Reopen a project with an image: the image was missing in the preview and in the export. | `MediaPanel.tsx` was the only place that loaded it | Fixed `8127414` |
| 8 | Reopen an upright "Original" project: it became 1280x720 and the layout moved. | `Screen.tsx:43` | Fixed `dc5dbfb`, `8127414` |
| 9 | Export in a browser that cannot write AAC (Chrome on Linux): no sound, no message. | `videoCodecSelect.ts`, `isAudioEncodingSupported` | Fixed `7cdf8f0` (Opus) |
| 10 | Export with full browser storage: "Export failed" although the video was finished. | `renderVideo.ts:112`, `clientRender.ts:283, 866` | Fixed `d06ae24` |

## Medium
| # | Bug and how to repeat it | File | State |
| --- | --- | --- | --- |
| 11 | A failed save was not tried again until the next edit. | `useProjectAutosave.ts` | Fixed `dc5dbfb` |
| 12 | Delete everything and reload: it was back. | `useProjectAutosave.ts` | Fixed `dc5dbfb` |
| 13 | Sign out: the last edits were lost and the project stayed open. The next user got "Save failed" for ever. | `useAuthContext.tsx`, `ProfileMenu.tsx` | Fixed `dc5dbfb` |
| 14 | Same project in two tabs: the older one overwrote the newer one silently. | `app/api/projects/[id]/route.ts` | Fixed `dc5dbfb` |
| 15 | Database or network trouble while checking the session looked like being signed out. | `useAuthContext.tsx`, `app/api/auth/me` | Fixed `da3b932`, `93df5a4` |
| 16 | Sign in without a connection: the button stayed on "Please wait". | `useAuthContext.tsx` | Fixed `93df5a4` |
| 17 | The session ended on the server: "Save failed" for ever, no reason given. | `useProjectAutosave.ts` | Fixed `dc5dbfb` |
| 18 | After signing out, the start screen still listed the projects of the last user. | `StartupScreen.tsx` | Fixed `93df5a4` |
| 19 | New projects inherited the file links of all earlier ones: needless permission questions, wrong file with the same name. | `mediaHandleStore.ts` | Fixed `dc5dbfb` |
| 20 | A text that ends at exactly 5 s became longer after reopening. | `ClipFlowApp.tsx` | Fixed `dc5dbfb` |
| 21 | Importing an audio or unknown file did nothing, without a message. | `MediaPanel.tsx`, `mediaImportError` was never shown | Fixed `8127414` (message only) |
| 22 | A broken video stayed in the library. | `addClipToTimeline.ts` | Fixed `8127414` |
| 23 | Import several videos at once: the last one decided the size. | `addClipToTimeline.ts:47` | Fixed `8127414` |
| 24 | A 4 s video exported as 5 s with a black end. | `useAppContext.tsx`, `totalTime` | Fixed `8127414` |
| 25 | Relinking a file with another name: nothing happened, no message. | `MediaRelinkBanner.tsx` | Fixed `8127414` |
| 26 | Export with missing media: black parts without a warning. | `RenderButton.tsx` | Fixed `d06ae24` |
| 27 | Remove a background-removed clip, wait a minute, undo, reload: the local copy was gone. | `useBgRemovedRestore.ts:83` | Fixed `8127414`, test added later (`undo`) |
| 28 | On a phone the delete button of a project could not be seen, so the limit of 3 could not be solved. | `RecentProjectsPanel.tsx:166`, `StartupScreen.tsx:494` | Fixed `8127414` |
| 29 | A wrong project id in the address gave a server error instead of "not found". | `app/api/projects/[id]/route.ts` | Fixed `da3b932` |
| 30 | Removing a background-removed clip deletes its cloud copy at the next save. After undo it exists in this browser only. | `app/api/projects/[id]/route.ts` | Fixed `814c127`: marked first, deleted after 7 days if no project uses it |
| 31 | Reopen a project with background-removed clips: black in development, and the second such clip could stay black in the finished app. | `useBgRemovedRestore.ts`, `cancelled` | Fixed `c7abbb8` |
| 32 | Reopen a project with only background-removed clips: empty timeline, "No Media" over the picture. | `TimeLine.tsx:45`, `Layers.tsx:52`, `Screen.tsx:223` | Fixed `c7abbb8` |
| 33 | Sign in in one tab: other tabs still showed "Sign in". After changing the account, a tab saved its project into the other account. | `useAuthContext.tsx` | Fixed `2f07a06` |

## Low, not fixed
- Several creates at the same moment pass the limit of 3 projects (8 at once made 5). The same small gap exists for two saves in the same instant.
- If the answer to the very first save is lost, a second copy of the project can be created.
- A cancelled export goes on in the background until it is finished, then it is thrown away.
- All projects are called "Untitled project". The project count in the profile menu can be out of date.
- Projects are buttons with a delete button inside (invalid HTML); the open project cannot be deleted from the panel.
- Phone start screen: the "Sign in" button covers part of the title. Phone editor: the player bar is cut off.
- Files placed in template slots must be located again after a reload. A broken template video becomes a silent 5 s clip.
- "Exit template" clears everything without asking (undo works).
- Two different files with the same name are linked to the same file.
- A sign-in request with an empty body answers 500.
- Background removal does not say so when its copy cannot be stored.
- `project_history` in the database grows every time a project is opened.
- File links and drawings belong to the browser, not to the account. On a shared computer the next user can see the
  drawings. Exports are separated by account from now on; older ones have no owner and stay visible to everybody there.

## Big changes, only listed
"Forgot password" and confirming the address at sign-up (plan: `docs/plans/account-emails.md`; until then somebody can register
another person's address before that person uses Google), importing audio files, names and pictures for projects,
relinking a renamed file, a safer admin cookie.

## Sign-in protection (added afterwards)
Wrong passwords are limited for users and for the admin (`src/lib/loginLimit.ts`):

| Limit | Attempts | Wait |
| --- | --- | --- |
| One account from one address | 5 | up to 15 minutes |
| One address, all accounts | 30 | up to 15 minutes |
| One account from all addresses | 20 | up to 60 minutes |

- The counts are in the database (new table `login_attempts`), so they hold across restarts and several servers. An attempt is
  counted before the password is checked, so many guesses at the same moment do not help. Right passwords do not count.
- The app tries to create the table by itself, as it already does for other small changes. If it cannot, sign-in works, the log
  warns, and the attempts are counted in the memory of each server. `db/2026-12-29-additions.sql` creates it by hand.
- Addresses and emails are stored as hashes. An unknown email is limited in the same way as a known one.
- While the wait lasts, the right password is refused too. Somebody with many addresses can therefore keep an account waiting;
  existing sessions and Google sign-in go on working. The admin has one shared password, so this can hit the admin page too.
- The address comes from the header that Netlify sets. On another host it must be checked again (`clientAddress`).
- Found while testing and fixed: two sign-ins of one account in the same second answered with a server error.

## Storage of exported videos
- The browser keeps the last 5 exports per account. Before an export that would remove an old one, ClipFlow names it with
  date and size and offers "Download" and "Cancel". It is removed only after the new one is stored, or before if the storage is full.
- "Recent" shows the exports, the space they use, the space of the whole site, and "Delete all".
- Warning when less than 500 MB are left or more than 90% is used, there and before an export.
- Projects and drawings are never deleted automatically.

![Asking first, the list, full storage, missing media](export-and-storage.jpg)
![Two tabs](two-tabs.jpg)
![Phone: exports, and projects that can be deleted](phone.jpg)

## Choices made without asking
- Signing out saves and then closes the project.
- Two versions of a project: saving stops until the user picks one. Nothing is merged.
- A project deleted elsewhere is saved as a new one when its open copy is edited.
- Opus instead of no sound, with a note, because some players cannot play it.
- Audio import only got a clear message. It would be a new feature.

## Tests
`tests/project-saver.test.mjs`, `tests/export-storage.test.mjs`, `tests/login-limit.test.mjs` and `tests/editor-bugs.browser.mjs` (its header says how to
start it; it refuses a server that does not use the fake database).

| Check | Result |
| --- | --- |
| `tsc`, unit suite | Clean, 254 of 254 |
| `editor-bugs` | 16 of 16 sections. In the full run, `storage` once waited 45 s for a download that did not come. Not explained; it did not come back in about 30 more runs. The test now keeps a picture if it does |
| `ai-animate`, `ai-generated-canvas` | 8 of 8 and 5 of 5 sections |
| `ai-export`, `ai-layout`, `ai-layout-ui`, `ai-motion-lifecycle`, `ai-parts`, `ai-procedural`, `ai-provider-led`, `ai-render`, `ai-simple`, `ai-svg`, `ai-video` | Pass, with the videos of `tests/support/media.mjs` |
| `ai-real-video`, `ai-live` and the benchmarks | Not run: they call real models |

Not tested: the real database, Cloudinary and Google; the system's file picker and permission question (the tests use
the browser's private files); Firefox and Safari, including the FFmpeg export; a real phone; a storage that is really full
(the test makes the write fail).
