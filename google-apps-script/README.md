# Wedding RSVP and Wedding Weekend

The website and Apps Script are deployed separately. Publishing this repository
does **not** update the Google Apps Script web app.

## Wedding Weekend and room assignments

The guide reads a completed Yes RSVP using `action=status&weekend=1`. The
Invitation tab controls the greeting and Holy Matrimony, including Saturday’s
shuttle. For You shows a welcome note and the party's stay. The Cruise and
Wedding tabs contain the full schedules.

In **Invitation**, use **Personalized link** (F) for the original invitation
and **Wedding Weekend** (U) for direct access to the guide. Column U uses
the invitation ID in S and stays blank until G shows **✅ Attending**.
If you extend the sheet, fill down the formula in U with the other link formulas.
Keep both links private. The ID grants access to that party's room details.
Name-only links still open the itinerary but omit roommates.
Roommates are never included in the regular status response or local cache.

The existing Apps Script project has a **Script property** named
`WEEKEND_ROOMS`. Its JSON value has this structure, with illustrative values
only.

```json
{"spreadsheetId":"private-file-id","tab":"Rooming","aliases":[["Host spelling","Hotel spelling"]]}
```

The sheet has the headers **NAME #1**, **NAME #2**, **Extra Bed**, **CHECK IN**,
**CHECK OUT** in C2:G2. The last two columns are dates. The lookup covers
the nights of 8 and 9 January 2027. An optional numeric `sourceYear` allows
the same January dates from a hotel template saved with another year.
The script reads the list each time a guest opens the guide. It never writes
to the hotel file. Keep the file private.

Room access requires an unambiguous match between the invitation, confirmed
guest and hotel entry. Roommates can be on a different invitation. Correct
spelling differences with an explicit alias in the private property.
Use just names in the three occupant columns, including the extra bed.
An unmatched or ambiguous booking shows a contact prompt. Guests with
self-arranged stays or a Ritz-Carlton booking do not see Century Park rooms.

## Wedding Weekend opens

**Invitation** columns X, Y and Z show the first visit, most recent visit
and total visits for each invitation ID in S. Couples sharing a link share
the count. The Dashboard totals opened invitations and visits. Columns K
through M and **Opens log** continue to cover the original invitation.

The **Weekend opens** tab records one row per visible, confirmed guide load.
Its columns are **Opened at (WIB)**, **Invitation no.**, **Invitation name**,
**Invitation key** and **Visit ID**. Keep the last two hidden columns with
their rows when sorting. The invitation key stays the same if a name changes.
The visit ID expires from the lookup cache after 30 minutes. Retries use
the same ID and refreshes start new visits. A status lookup alone makes no
entry. The guide still works when logging is unavailable. Tracking starts
at deployment, with no backfill from the original invitation.

For guide-only code changes, save Code.gs and deploy a new version of the
existing web app. No spreadsheet migration or setup is needed. Run the
offline checks with `node --test tests/*.test.js`.

## October 2026 upgrade for older RSVP sheets

1. In Google Sheets, choose **File → Make a copy** to keep a backup, then return
   to the original wedding Sheet.
2. Open your wedding Apps Script project and replace its code with **all of
   [Code.gs](Code.gs)**, then save.
3. Select **upgradeRsvpReliability** in the function dropdown and click **Run**.
   This validates the current layout and adds invitation/save IDs, the
   **Ritz-Carlton by default** checkbox column, and the **RSVP errors** tab in
   place. Existing response rows, dates, approved wishes, dietary/dinner choices,
   accommodation, and custom columns are preserved.
   Wait for successful completion. If it reports an error, keep the existing
   deployment running and review the error before deploying.
4. Immediately choose **Deploy → Manage deployments → Edit → New version →
   Deploy**. Keep the existing web app deployment and URL. Saving the code alone
   does not update the website's backend.

Use this upgrade function for the existing live wedding Sheet. Full `setup()`
is available for new sheets or older layouts; it reads and rebuilds tabs, so
keep a backup before using it. Both routines share the RSVP write lock and
flush pending writes before releasing it. Submissions may briefly wait/retry
while the upgrade is running.

The website remains compatible with the previous deployed script while this
update is pending. Its retry and draft recovery changes work with that version;
stable invitation IDs, exact save acknowledgements, and failure logging require
the new script deployment.

## Changes

- Busy or lost network replies are retried with the same save ID. The website
  reads back the exact save, and keeps an unconfirmed submission on that device
  for retry after a reload.
- Each named invitation receives a permanent **Invitation ID** during the
  upgrade, `setup()`, or `refreshLinks()`. New links put the ID before the long guest name. Existing
  name links still work through current names, aliases, or a unique long prefix.
  Unknown or ambiguous links receive an error instead of creating orphan RSVPs.
- Responses and the Guest List use invitation IDs, including after row movements
  or name corrections. RSVP columns P–R hold the ID, latest save ID, and the last
  40 successful save IDs. These prevent recent delayed retries from overwriting
  a later edit even if Google's optional cache has been evicted.
- Save confirmation follows the RSVP, Guest List, and Invitation status writes.
  A partial failure remains retryable instead of appearing complete.
- Opening logs use a short lock wait so they do not queue for 30 seconds ahead
  of RSVP submissions.
- Failed RSVP/detail requests record their requested attendance, guest count,
  identity, save ID, and reason in **RSVP errors**. A failure log is evidence of
  an attempted answer, not proof that it was saved. Only RSVP confirms the save.
  Historical attempts from before this deployment cannot be reconstructed.
- On the **Invitation** tab, tick **Ritz-Carlton by default** for each assigned
  invitation. Those guests see the hotel already arranged, are not asked to
  choose an accommodation, and can confirm one or two nights. The backend also
  applies the assignment if an older page sends another hotel choice. All boxes
  start unchecked; tick only the invitations you have assigned.

## Managing invitations

Keep an Invitation ID when correcting a person's name or moving their whole
row. After adding named rows, run `refreshLinks()` before sending their links.
When reusing a row for a different person, clear **both Invitation ID and Link
names**, then run `refreshLinks()`. Do not copy another invitation's ID.

## Verification

Run from this repository with Node.js:

```text
node tests/rsvp-backend.test.js
node tests/rsvp-reliability.test.js
node tests/rsvp-upgrade.test.js
node tests/mobile-forms.test.js
```

The tests use in-memory Sheets. Browser checks also used a local simulated
backend, including declines, retries, lost POST replies, draft recovery,
attendance changes, per-guest diet/dinner choices, and accommodation confirmation.
No test answers are submitted to the live Google Sheet.

Upgrade checks verify preservation of existing responses and custom columns,
repeat runs, a failure midway through adding columns followed by a successful
retry, rejection of a changed layout before writes, and flushing before unlock.
