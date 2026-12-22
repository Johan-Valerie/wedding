/**
 * Johan & Valerie — WEDDING RSVP backend (Google Apps Script)
 * ──────────────────────────────────────────────────────────
 * Lives inside the "Johan & Vali RSVP" Google Sheet. Separate from the
 * engagement sheet — do not point this at that one.
 *
 * UPDATE THE EXISTING LIVE WEDDING SHEET:
 *   1. Make a backup copy of the Sheet, then paste this file and Save.
 *   2. Run upgradeRsvpReliability(). It adds this update's columns in place;
 *      it does not clear/rebuild the existing RSVP, Invitation or Guest List.
 *   3. Deploy → Manage deployments → edit → New version → Deploy.
 *      Keep the existing deployment URL.
 *
 * FULL SETUP (new sheets or older layouts, after making a backup):
 *   1. Extensions → Apps Script, paste this file, Save.
 *   2. Run setup() and grant permissions.
 *   3. Deploy → Manage deployments → ✏ → Version: New version → Deploy.
 *      (First time only: Deploy → New deployment → Web app,
 *       Execute as: Me, Who has access: Anyone, and put the /exec URL in
 *       assets/js/main.js as API_URL.)
 *   Do 2 and 3 back to back. Saving alone does NOT update the live web app.
 *
 *   This version supports saving edits before final RSVP confirmation,
 *   including clearing an old wish and saving one guest's welcome-dinner
 *   choice while another is still unanswered. Final confirmation still
 *   requires every attending guest's dinner choice.
 *
 * THE SIX TABS
 *   Invitation — one row per invitation (what used to be "Guests"). Column A
 *                is the invitation number: the row's position, by formula.
 *                Type a Guest name (and a Companion for a couple) and the
 *                personalized link appears.
 *
 *                The Holy Matrimony tickbox adds &hm=1 to that row's link,
 *                which shows the 3 PM ceremony card. New websites also read
 *                current seats, names and Holy Matrimony from this Sheet.
 *
 *                Status, Pax confirmed, Accommodation and Nights are written
 *                by this script, not by formulas (see syncInvitationStatus_).
 *                Phone (WhatsApp) is kept for sending invitations later.
 *
 *                WHATSAPP MESSAGE and SEND ON WHATSAPP (after the other
 *                columns, found by header). Each row's invitation message in
 *                the couple's wording (INVITE_MESSAGE): its name, seats, the
 *                Holy Matrimony line when ticked, and its link. The send link
 *                opens WhatsApp with the message typed out, to the row's
 *                phone number. Both are formulas, like the link.
 *
 *                LINK NAMES (after the other columns). Every name this row's
 *                link has carried, one per line; an answer under ANY of them
 *                counts for this row. A sent link cannot change, so shorten a
 *                companion's name or add a surname after it went out and the
 *                guest still answers under the OLD name — without this column
 *                that answer belonged to no row. It fills itself: refreshLinks()
 *                adds each row's current name, editing a Guest name / Companion
 *                cell keeps the name it had (onEdit), and opening or answering
 *                adds the name the guest used. Type a name in by hand to claim
 *                a stray answer. If you REUSE a row for a different person,
 *                clear this cell AND its Invitation ID before running
 *                refreshLinks(), so the previous guest's response cannot
 *                become the new guest's response.
 *
 *                INVITATION ID is generated once per named row and placed
 *                before the name in new links. It is the primary identity;
 *                Link names remain available for already-sent older links.
 *
 *                RITZ-CARLTON BY DEFAULT is an admin checkbox. When ticked,
 *                the guest sees The Ritz-Carlton, Bangkok as already arranged
 *                and is not asked to choose a hotel. They can confirm one or
 *                two nights and an optional arrival time on the same page.
 *   Guest List — one row per confirmed person, written by the site. Each
 *                invitation's rows are replaced whenever it re-submits.
 *                Diet and welcome-dinner attendance are selected per guest; Table/Room columns
 *                stay with the person when the invitation is edited.
 *   RSVP       — the raw submissions, one row per invitation, plus the
 *                Approved checkbox that gates a wish onto the site. Guest
 *                diets and welcome-dinner choices are saved for repeat edits.
 *   Opens log  — one row each time OPEN INVITATION is tapped on a personal
 *                link (the site counts the tap, not the page load): when, which
 *                invitation, the exact link, what that link shows, and whether
 *                it still matches the Sheet. "No" = that guest holds a link
 *                from before a change (Holy Matrimony ticked, seats changed,
 *                renamed); re-send them the link in column F. Created by
 *                setup()/refreshLinks(), never cleared by anything.
 *   Dashboard  — counts only; holds no data of its own.
 *   RSVP errors — failed RSVP/detail saves, including the requested
 *                attendance, save ID and reason. Never cleared by setup().
 *
 * Rows are matched by Invitation ID. Old records/links with no ID can match
 * the current name or Link names; a unique, sufficiently long shortened
 * legacy name can also be linked. Ambiguous/unknown identities are refused.
 * The invitation number is only the row's position; refreshLinks() updates
 * its copies in RSVP and Guest List after rows move.
 *
 * setup() rebuilds tabs from values read by HEADER NAME, so data
 * follows its column when columns move, and it keeps any column it does not
 * know (moved to the right of the standard ones, as plain values) instead of
 * erasing it.
 *
 * RSVP columns are APPEND-ONLY on purpose. Between running setup() and
 * deploying the new version, the OLD deployment is still live and writes RSVP
 * rows by column position; as long as no existing RSVP column moves, a guest
 * answering in that minute still lands in the right cells.
 */

var RSVP_SHEET  = 'RSVP';
var INV_SHEET   = 'Invitation';
var GLIST_SHEET = 'Guest List';
var DASH_SHEET  = 'Dashboard';
var LEGACY_INV  = 'Guests';          // pre-rename name, migrated on setup()
var OPENS_SHEET = 'Opens';           // pre-July open log, folded in on setup()

var SITE_URL = 'https://johan-valerie.github.io/wedding/';
var TZ       = 'Asia/Jakarta';

/* Invitation rows get their number, link and tickbox at least this far down,
   so a name typed into any row gets its link without running anything. */
var FILL_ROWS = 1000;

/* RSVP columns (1-based) — append-only, see above */
var COL = { TIME:1, KEY:2, NAME:3, ATTENDING:4, PAX:5, WISHES:6, APPROVED:7,
            ACCOM:8, NIGHTS:9, ARRIVAL:10, DETAILS_AT:11, INVNO:12, GUESTS:13, DIETS:14, WELCOME:15,
            INV_ID:16, SAVE_ID:17, SAVE_HISTORY:18 };
var HEADERS = ['Timestamp','Guest link (key)','Invitation name','Attending','Pax',
               'Wishes','Approved','Accommodation','Nights','Arrival','Details completed',
               'Invitation no.','Guest names','Guest diets','Guest welcome dinner',
               'Invitation ID','Last save ID','Recent save IDs'];

/* Invitation columns (1-based) */
var ICOL = { NO:1, NAME:2, COMPANION:3, SEATS:4, HOLMAT:5, LINK:6, STATUS:7, PAX:8,
             ACCOM:9, NIGHTS:10, FIRST:11, LAST:12, OPENS:13, PHONE:14 };
var IHEADERS = ['Invitation no.','Guest name','Companion name','Max seats','Holy Matrimony',
                'Personalized link','Status','Pax confirmed','Accommodation','Nights',
                'First opened (WIB)','Last opened (WIB)','Opens','Phone (WhatsApp)'];
/* Link names is always FOUND BY ITS HEADER, never assumed to be column O: on a
   sheet laid out by an earlier version it is appended after whatever is there,
   and a column you added yourself must not be written over. setup() carries it
   like any column of yours. */
var LINKNAMES_HEADER = 'Link names';
var INV_ID_HEADER = 'Invitation ID';
var RITZ_DEFAULT_HEADER = 'Ritz-Carlton by default';
var SAVE_LOG_SHEET = 'RSVP errors';
var SAVE_LOG_HEADERS = ['Time (WIB)', 'Action', 'Name on link', 'Invitation ID',
                        'Save ID', 'Requested attendance', 'Requested pax', 'Error', 'Retryable'];

/* WhatsApp: each invitation's message, in the couple's wording, and a link
   that opens WhatsApp with it typed out. Both are formulas down the tab, so
   they follow the row as it is typed, and both columns are found by their
   header, like Link names. {name}, {seats} and {link} come from the row; a
   line starting {holy} is there only when Holy Matrimony is ticked.
   {weekend} appears only with the completed RSVP's Wedding Weekend link. */
var MESSAGE_HEADER = 'WhatsApp message';
var SEND_HEADER    = 'Send on WhatsApp';
var INVITE_MESSAGE = [
  'Dear, {name}',
  '',
  'With great joy, we invite you to celebrate',
  '',
  '*THE WEDDING OF*',
  '',
  '*JOHAN GANDA WIJAYA*',
  '&',
  '*EMANUELLA VALERIE DIDY*',
  '',
  '',
  '*FRIDAY, 8 JANUARY 2027*',
  'Welcome Dinner',
  'Sunset Cruise by Meridian 2',
  '',
  '3:30–4:15 PM — Registration at ICONSIAM Pier 1',
  'View on Maps → https://www.google.com/maps/search/?api=1&query=ICONSIAM+Pier+1+Bangkok',
  '',
  '4:30 PM — Boarding at ICONSIAM Pier 2',
  'View on Maps → https://www.google.com/maps/search/?api=1&query=ICONSIAM+Pier+2+Bangkok&query_place_id=ChIJA-aWEgCZ4jARADabmoaLl3k',
  '',
  'Dress Code — *All White*',
  '',
  '*SATURDAY, 9 JANUARY 2027*',
  '{holy}3:00 PM — Holy Matrimony',
  '4:30 PM — Cocktail Party',
  '6:00 PM — Wedding Reception',
  '📍 La Chapelle Bangkok, Thailand',
  '',
  '*Dress Code: Understated Elegance*',
  '* Ladies: Formal attire in pastel yellow, pastel green, pastel pink, or khaki. Kindly avoid beading, sequins, and glitter.',
  '* Gentlemen: A classic suit in black or khaki.',
  '',
  'With love, we kindly ask that no little ones join us, as our wedding will be an *adults-only celebration*.',
  '',
  'We have reserved {seats} in your honor.',
  '',
  'Please view your invitation and complete your RSVP by *9 December 2026* through the link below:',
  '{link}',
  '',
  '{weekend}*Your Wedding Weekend details*',
  'We look forward to celebrating this special day with you.',
  '',
  'With love,',
  'Johan & Valerie'
];

/* Guest List columns (1-based) */
var GLCOL = { NO:1, GUEST:2, INVNO:3, INVNAME:4, WHEN:5, DIET:6, WELCOME:7, INV_ID:8 };
var GLHEADERS = ['No.','Guest name','Invitation no.','Invitation name','Confirmed (WIB)','Diet','Welcome dinner','Invitation ID'];

/* Opens log — one row per opened invitation, with the exact link used.
   "Page shown" records the URL's fallback settings; new websites also load
   the current invitation settings from the status lookup.
   "Matches the Sheet?" compares the link with the row as it is NOW.
   (Not the pre-July "Opens" tab above, which setup() folds in and deletes.) */
var OLOG_SHEET = 'Opens log';
var WEEKEND_LOG = 'Weekend opens';
var OLHEADERS  = ['Time (WIB)','Invitation no.','Name on link','Page shown',
                  'Matches the Sheet?','Link opened'];

var ACCOM_LABELS = {
  provided: 'Arranged hotel (hosted)',
  ritzDefault: 'The Ritz-Carlton, Bangkok',
  upgrade:  'Upgrade hotel (own expense)',
  self:     'Self-arranged',
  custom:   'Custom arrangements'
};

/* The standard Century Park choice is at most two hosted nights. Longer stays are
   arranged directly and saved as Custom arrangements. */
var HOSTED_NIGHTS = 2;

var STATUS = {
  ATTENDING: '✅ Attending',
  PENDING:   '✅ Attending · details pending',
  DECLINED:  '❌ Declined',
  OPENED:    '👀 Opened',
  UNOPENED:  '⏳ Not opened'
};

/* ═══════════════ SETUP ═══════════════ */

/** Live upgrade for the current 15-column RSVP / 7-column Guest List layout.
 * Validate first, then add metadata without clearing any existing sheet.
 * Full setup() is still available for new sheets and older layouts. */
function upgradeRsvpReliability() {
  var msg = withLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var r = sheet_(RSVP_SHEET), g = sheet_(GLIST_SHEET), s = sheet_(INV_SHEET);
    requireUpgradeLayout_(r, HEADERS, COL.WELCOME, RSVP_SHEET);
    requireUpgradeLayout_(g, GLHEADERS, GLCOL.WELCOME, GLIST_SHEET);
    requireUpgradeLayout_(s, IHEADERS, IHEADERS.length, INV_SHEET);
    var errors = ss.getSheetByName(SAVE_LOG_SHEET);
    if (errors && errors.getLastRow())
      requireUpgradeLayout_(errors, SAVE_LOG_HEADERS, SAVE_LOG_HEADERS.length, SAVE_LOG_SHEET);

    addUpgradeColumns_(r, HEADERS, COL.WELCOME);
    addUpgradeColumns_(g, GLHEADERS, GLCOL.WELCOME);
    setupSaveLog_(ss);
    var n = s.getLastRow() - 1;
    if (n > 0) {
      var idCol = ensureInvitationIds_(s, n), formula = invitationLinkFormula_(idCol), links = [];
      for (var i = 0; i < n; i++) links.push([formula.replace(/\{r\}/g, i + 2)]);
      s.getRange(2, ICOL.LINK, n, 1).setFormulas(links);
    }
    ensureRitzDefaultColumn_(s);
    restampNumbers_();
    return 'RSVP reliability upgrade complete. Existing answers kept in place. ' +
      'Now deploy a New version of the existing web app.';
  });
  Logger.log(msg);
  return msg;
}

/** Stop before any changes if this is not the known live layout, or if the
 * new metadata columns already exist elsewhere. Never guess over custom data. */
function requireUpgradeLayout_(s, headers, base, label) {
  var head = s.getRange(1, 1, 1, Math.max(s.getLastColumn(), base)).getValues()[0];
  for (var i = 0; i < base; i++) {
    if (head[i] !== headers[i]) throw new Error('Upgrade stopped before changes: ' + label +
      ' column ' + col_(i + 1) + ' must be "' + headers[i] + '". Review the layout before updating.');
  }
  for (var j = base; j < headers.length; j++) {
    for (var k = 0; k < head.length; k++) {
      if (head[k] === headers[j] && k !== j) throw new Error('Upgrade stopped before changes: ' +
        label + ' has "' + headers[j] + '" in an unexpected column.');
    }
  }
}

/** Insert missing metadata columns before custom columns, preserving their
 * cells, formulas, notes and formatting. Standard answer columns stay put. */
function addUpgradeColumns_(s, headers, base) {
  for (var i = base; i < headers.length; i++) {
    var c = i + 1;
    if (c <= s.getMaxColumns() && s.getRange(1, c).getValue() === headers[i]) continue;
    if (c <= s.getMaxColumns()) s.insertColumnBefore(c);
    else s.insertColumnsAfter(s.getMaxColumns(), 1);
    s.getRange(1, c).setValue(headers[i])
      .setFontWeight('bold').setBackground('#292929').setFontColor('#ffffff');
    s.getRange(2, c, s.getMaxRows() - 1, 1).clearDataValidations().setNumberFormat('@');
  }
}

function setup() {
  var msg = withLock_(function () {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    ss.setSpreadsheetTimeZone(TZ);
    setupRsvp_(ss);
    var report = setupInvitation_(ss);
    setupGuestList_(ss);
    restampNumbers_();
    setupOpensLog_(ss);
    setupSaveLog_(ss);
    setupDashboard_(ss);
    return 'Setup complete.\n\n' +
      'Tabs: Invitation (was "Guests", now numbered in column A), Guest List ' +
      '(filled in by the site), RSVP, Opens log, RSVP errors, Dashboard.\n\n' +
      'Now Deploy → Manage deployments → edit → New version, so the live web ' +
      'app picks this up. Until you do, the old version is still answering.' +
      reportText_(report);
  });
  // Outside the lock: the dialog waits for a click, and guests must not.
  try { SpreadsheetApp.getUi().alert(msg); } catch (err) { Logger.log(msg); }
  return msg;
}

/** RSVP keeps its rows: they are re-read by header name and re-laid-out. */
function setupRsvp_(ss) {
  var s = ss.getSheetByName(RSVP_SHEET);
  var t = readTable_(s, HEADERS, { 'Invitation name': ['Name'] });
  var rows = t.rows.filter(function (r) {
    return String(r[COL.KEY - 1]).trim() !== '' || r.slice(HEADERS.length).some(hasData_);
  });
  var head = HEADERS.concat(t.extraHeaders);

  if (!s) s = ss.insertSheet(RSVP_SHEET);
  s.clear();
  s.getRange(1, 1, s.getMaxRows(), s.getMaxColumns()).clearDataValidations();
  ensureSize_(s, rows.length + 1, head.length);
  s.getRange(1, 1, 1, head.length).setValues([head])
   .setFontWeight('bold').setBackground('#292929').setFontColor('#ffffff');
  s.setFrozenRows(1);
  s.setColumnWidth(COL.KEY, 200);
  s.setColumnWidth(COL.WISHES, 320);
  s.setColumnWidth(COL.GUESTS, 220);
  s.setColumnWidth(COL.DIETS, 150);
  s.setColumnWidth(COL.WELCOME, 170);
  // Arrival stays plain text ("2027-01-08 14:00"), or Sheets turns it into a date.
  // Format BEFORE the values go back, since clear() dropped the old format.
  s.getRange(2, COL.ARRIVAL, s.getMaxRows() - 1, 1).setNumberFormat('@');

  if (rows.length) {
    s.getRange(2, 1, rows.length, head.length).setValues(rows);
    ensureTickboxColumn_(s, COL.APPROVED, rows.length);
  }
}

/** "Guests" becomes "Invitation", gaining a formula-filled number in column A. */
function setupInvitation_(ss) {
  var s = ss.getSheetByName(INV_SHEET);
  var legacy = ss.getSheetByName(LEGACY_INV);

  // An old "Guests" tab is the same data under old headers.
  if (!s && legacy) { legacy.setName(INV_SHEET); s = legacy; legacy = null; }

  // 'Title' is read alongside so a pre-July Title column folds into the name.
  var READ = IHEADERS.concat(['Title']);
  var ALIASES = { 'Invitation no.': ['No.'], 'Guest name': ['Name'] };
  var t = readTable_(s, READ, ALIASES);
  if (legacy) {
    var old = readTable_(legacy, READ, ALIASES);
    var named = function (tab) {
      return tab.rows.some(function (r) { return String(r[ICOL.NAME - 1]).trim() !== ''; });
    };
    if (named(old) && named(t)) {
      throw new Error('Both an "' + INV_SHEET + '" and a "' + LEGACY_INV + '" tab hold guests. ' +
                      'setup() has changed nothing — merge them into one tab, delete the other, ' +
                      'and run setup() again.');
    }
    if (named(old)) t = old;
    ss.deleteSheet(legacy);
  }

  var TITLE = IHEADERS.length;          // where the Title column was read into
  var X = READ.length;                  // columns this script does not know start here
  var head = IHEADERS.concat(t.extraHeaders);

  if (!s) s = ss.insertSheet(INV_SHEET);
  s.clear();
  /* clear() keeps data validation. The Holy Matrimony tickboxes used to sit in
     column D, which is now Max seats — left in place they would turn every
     seat count into a broken checkbox. */
  s.getRange(1, 1, s.getMaxRows(), s.getMaxColumns()).clearDataValidations();
  ensureSize_(s, Math.max(FILL_ROWS, t.rows.length + 1), head.length);
  s.getRange(1, 1, 1, head.length).setValues([head])
   .setFontWeight('bold').setBackground('#292929').setFontColor('#ffffff');
  s.setFrozenRows(1);
  s.setColumnWidth(ICOL.NO, 110);
  s.setColumnWidth(ICOL.NAME, 200);
  s.setColumnWidth(ICOL.COMPANION, 180);
  s.setColumnWidth(ICOL.HOLMAT, 120);
  s.setColumnWidth(ICOL.LINK, 420);
  s.setColumnWidth(ICOL.STATUS, 220);
  s.setColumnWidth(ICOL.ACCOM, 200);
  s.setColumnWidth(ICOL.FIRST, 150);
  s.setColumnWidth(ICOL.LAST, 150);
  s.setColumnWidth(ICOL.PHONE, 150);
  // Phone stays text, so a leading 0 or + survives. Format before values.
  s.getRange(2, ICOL.PHONE, s.getMaxRows() - 1, 1).setNumberFormat('@');

  /* Rows go back exactly where they were, blank ones included. A blank row
     can be a deliberate gap between groups, and closing it up would renumber
     every invitation below it. */
  var out = t.rows.map(function (r) {
    var name  = String(r[ICOL.NAME - 1] || '').trim();
    var title = String(r[TITLE] || '').trim();
    if (title) name = (title + ' ' + name).trim();     // fold old Title into the name
    return ['', name, String(r[ICOL.COMPANION - 1] || '').trim(), r[ICOL.SEATS - 1],
            r[ICOL.HOLMAT - 1] === true, '', '', '', '', '',
            stamp_(r[ICOL.FIRST - 1]), stamp_(r[ICOL.LAST - 1]),
            parseInt(r[ICOL.OPENS - 1], 10) || '',
            String(r[ICOL.PHONE - 1] || '').trim()].concat(r.slice(X));
  });
  if (out.length) s.getRange(2, 1, out.length, head.length).setValues(out);

  foldOpensTab_(ss, s);
  SpreadsheetApp.flush();
  return writeInvitationFormulas_(s);
}

/** Written by the site. Setup only creates it and keeps whatever is there. */
function setupGuestList_(ss) {
  var s = ss.getSheetByName(GLIST_SHEET);
  var t = readTable_(s, GLHEADERS);
  var rows = t.rows.filter(function (r) {
    return String(r[GLCOL.GUEST - 1]).trim() !== '' || r.slice(GLHEADERS.length).some(hasData_);
  });
  var head = GLHEADERS.concat(t.extraHeaders);

  if (!s) s = ss.insertSheet(GLIST_SHEET);
  s.clear();
  ensureSize_(s, rows.length + 1, head.length);
  s.getRange(1, 1, 1, head.length).setValues([head])
   .setFontWeight('bold').setBackground('#292929').setFontColor('#ffffff');
  s.setFrozenRows(1);
  s.setColumnWidth(GLCOL.NO, 60);
  s.setColumnWidth(GLCOL.GUEST, 230);
  s.setColumnWidth(GLCOL.INVNO, 110);
  s.setColumnWidth(GLCOL.INVNAME, 230);
  s.setColumnWidth(GLCOL.WHEN, 160);
  s.setColumnWidth(GLCOL.DIET, 120);
  s.setColumnWidth(GLCOL.WELCOME, 150);

  numberGuestList_(rows);
  if (rows.length) s.getRange(2, 1, rows.length, head.length).setValues(rows);
}

/**
 * Creates the Opens log if it is missing. NEVER clears it — unlike the other
 * tabs it is history, and nothing else holds it. Only setup()/refreshLinks()
 * create it; a guest's visit never changes the shape of the spreadsheet.
 */
function setupOpensLog_(ss) {
  var s = ss.getSheetByName(OLOG_SHEET);
  if (!s) s = ss.insertSheet(OLOG_SHEET);
  if (String(s.getRange(1, 1).getValue()).trim() === '') {
    s.getRange(1, 1, 1, OLHEADERS.length).setValues([OLHEADERS])
     .setFontWeight('bold').setBackground('#292929').setFontColor('#ffffff');
    s.setFrozenRows(1);
    s.setColumnWidth(1, 140);
    s.setColumnWidth(3, 200);
    s.setColumnWidth(4, 220);
    s.setColumnWidth(5, 300);
    s.setColumnWidth(6, 460);
  }
}

function setupDashboard_(ss) {
  var d = ss.getSheetByName(DASH_SHEET) || ss.insertSheet(DASH_SHEET);
  d.clear();
  d.getRange(1, 1).setValue('JOHAN & VALERIE — WEDDING RSVP DASHBOARD')
   .setFontWeight('bold').setFontSize(14);
  /* Every range goes through INDIRECT, and that is the whole point of this
     block rather than a stylistic choice.

     A plain reference like Invitation!B2:B is a LIVE reference: insert rows at
     the top of the Invitation tab and Sheets rewrites it to Invitation!B6:B so
     it keeps pointing at the same cells. For a count that is exactly wrong —
     it should follow the header, not the rows that happened to be under it.
     This bit the engagement sheet: four inserted rows silently turned every
     total into "everything except the first four invitations".

     INDIRECT takes a STRING, which Sheets cannot rewrite, so these stay pinned
     to row 2 through any insert, delete or drag. */
  var I = function (range) { return 'INDIRECT("' + range + '")'; };
  var hosted = '"' + ACCOM_LABELS.provided + '"';
  /* Hotel rows count ATTENDING guests only. A guest who picks a hotel and
     later declines keeps that choice in the RSVP tab, and without this filter
     their room would still be counted — and booked. */
  var yes = I('RSVP!D2:D') + ',"Yes"';
  var hostedYes = '(' + I('RSVP!D2:D') + '="Yes")*(' + I('RSVP!H2:H') + '=' + hosted + ')';
  var nightsCol = I('RSVP!I2:I');
  var rows = [
    ['INVITATIONS', ''],
    ['Invitations on the list',     '=COUNTA(' + I('Invitation!B2:B') + ')'],
    ['  … invited to Holy Matrimony', '=COUNTIF(' + I('Invitation!E2:E') + ',TRUE)'],
    ['Seats allocated',             '=ARRAYFORMULA(SUM(IF(' + I('Invitation!B2:B') + '="",0,' +
                                    'IF(' + I('Invitation!D2:D') + '="",2,' + I('Invitation!D2:D') + '))))'],
    ['Links opened',                '=COUNTIF(' + I('Invitation!K2:K') + ',"<>")'],
    ['Total link opens',            '=SUM(' + I('Invitation!M2:M') + ')'],
    ['Opens with an outdated link', "=IFERROR(COUNTIF(INDIRECT(\"'" + OLOG_SHEET + "'!E2:E\"),\"No*\"),0)"],
    ['', ''],
    ['RESPONSES', ''],
    ['Responses received',          '=COUNTA(' + I('RSVP!B2:B') + ')'],
    ['Attending',                   '=COUNTIF(' + I('RSVP!D2:D') + ',"Yes")'],
    ['Declined',                    '=COUNTIF(' + I('RSVP!D2:D') + ',"No")'],
    ['Total seats needed',          '=SUMIF(' + I('RSVP!D2:D') + ',"Yes",' + I('RSVP!E2:E') + ')'],
    ['Names on guest list',         "=COUNTA(INDIRECT(\"'Guest List'!B2:B\"))"],
    ['Welcome dinner attendees',    "=COUNTIF(INDIRECT(\"'Guest List'!G2:G\"),\"Yes\")"],
    ['Welcome dinner declined',     "=COUNTIF(INDIRECT(\"'Guest List'!G2:G\"),\"No\")"],
    ['Wishes awaiting approval',    '=COUNTIFS(' + I('RSVP!F2:F') + ',"<>",' + I('RSVP!G2:G') + ',FALSE)'],
    ['', ''],
    ['ACCOMMODATION', ''],
    ['Arranged hotel (hosted) — rooms', '=COUNTIFS(' + yes + ',' + I('RSVP!H2:H') + ',' + hosted + ')'],
    ['  … seats in hosted rooms',   '=SUMIFS(' + I('RSVP!E2:E') + ',' + yes + ',' + I('RSVP!H2:H') + ',' + hosted + ')'],
    ['  … hosted room-nights',      '=SUMIFS(' + nightsCol + ',' + yes + ',' + I('RSVP!H2:H') + ',' + hosted + ')'],
    ['      of which on us (first ' + HOSTED_NIGHTS + ' per room)',
                                    '=ARRAYFORMULA(SUM(IF(' + hostedYes + ',IF(' + nightsCol + '>' + HOSTED_NIGHTS +
                                    ',' + HOSTED_NIGHTS + ',' + nightsCol + '),0)))'],
    ['      of which extra, guests pay Century Park',
                                    '=ARRAYFORMULA(SUM(IF(' + hostedYes + ',IF(' + nightsCol + '>' + HOSTED_NIGHTS +
                                    ',' + nightsCol + '-' + HOSTED_NIGHTS + ',0),0)))'],
    ['Upgrade hotel (own cost)',    '=COUNTIFS(' + yes + ',' + I('RSVP!H2:H') + ',"' + ACCOM_LABELS.upgrade + '")'],
    ['Self-arranged stay',          '=COUNTIFS(' + yes + ',' + I('RSVP!H2:H') + ',"' + ACCOM_LABELS.self + '")'],
    ['Custom arrangements',         '=COUNTIFS(' + yes + ',' + I('RSVP!H2:H') + ',"' + ACCOM_LABELS.custom + '")'],
    ['Details still pending',       '=COUNTIFS(' + I('RSVP!D2:D') + ',"Yes",' + I('RSVP!K2:K') + ',"")']
  ];
  if (ss.getSheetByName(WEEKEND_LOG)) rows.push(
    ['', ''], ['WEDDING WEEKEND', ''],
    ['Invitations opened', '=COUNTIF(' + I('Invitation!Z2:Z') + ',">0")'],
    ['Total guide opens', '=SUM(' + I('Invitation!Z2:Z') + ')']
  );
  d.getRange(3, 1, rows.length, 2).setValues(rows);
  d.getRange(3, 1, rows.length, 1).setFontWeight('bold');
  d.setColumnWidth(1, 260);
}

/**
 * Number, personalized link and Holy Matrimony tickbox down the tab, then the
 * status mirrors. The number is =ROW()-1, so every invitation's number is
 * always its current row.
 */
function writeInvitationFormulas_(s) {
  var n = Math.max(FILL_ROWS, s.getLastRow()) - 1;
  ensureSize_(s, n + 1, IHEADERS.length);
  var idCol = ensureInvitationIds_(s, n);
  var key  = 'TRIM(B{r}) & IF(TRIM(C{r})="", "", " & " & TRIM(C{r}))';
  var no   = '=IF(B{r}="","",ROW()-1)';
  var link = invitationLinkFormula_(idCol);
  var N = [], L = [];
  for (var i = 0; i < n; i++) {
    var r = i + 2;
    N.push([no.replace(/\{r\}/g, r)]);
    L.push([link.replace(/\{r\}/g, r)]);
  }
  s.getRange(2, ICOL.NO,   n, 1).setFormulas(N);
  s.getRange(2, ICOL.LINK, n, 1).setFormulas(L);
  writeMessageFormulas_(s, n, key);
  ensureTickboxColumn_(s, ICOL.HOLMAT, n);
  ensureRitzDefaultColumn_(s, n + 1);
  return syncInvitationStatus_(s);
}

/** Admin-owned assignment: checked invitations are shown the Ritz-Carlton
 * stay as already arranged, without a hotel choice on the guest form. */
function ensureRitzDefaultColumn_(s, rows) {
  var col = headerCol_(s, RITZ_DEFAULT_HEADER, 185,
    'Check this box to assign The Ritz-Carlton, Bangkok as this invitation’s accommodation. Guests will not be asked to choose a hotel.');
  var count = Math.max(FILL_ROWS, s.getLastRow(), rows || 0) - 1;
  ensureSize_(s, count + 1, col);
  ensureTickboxColumn_(s, col, count);
  return col;
}

function invitationLinkFormula_(idCol) {
  var key = 'TRIM(B{r}) & IF(TRIM(C{r})="", "", " & " & TRIM(C{r}))';
  return '=IF(B{r}="","", "' + SITE_URL + '?id=" & ' + col_(idCol) + '{r}' +
    ' & "&to=" & ENCODEURL(' + key + ')' +
    ' & "&max=" & IF(D{r}="",2,D{r}) & IF(E{r}=TRUE, "&hm=1", ""))';
}

/** An opaque identity before the long name, so a shortened or renamed link
 * still belongs to its invitation. Only admin upgrade/setup/refresh creates IDs. */
function ensureInvitationIds_(s, n) {
  var col = headerCol_(s, INV_ID_HEADER, 150,
    'Permanent invitation identity. Keep it when correcting a name. Clear this AND Link names when reusing a row for another person.');
  var names = s.getRange(2, ICOL.NAME, n, 1).getValues();
  var idRange = s.getRange(2, col, n, 1);
  var ids = idRange.getValues(), used = {}, changed = false;
  idRange.setNumberFormat('@');
  ids.forEach(function (r) { if (r[0]) used[String(r[0])] = true; });
  for (var i = 0; i < n; i++) {
    if (!String(names[i][0]).trim() || ids[i][0]) continue;
    var id;
    do { id = Utilities.getUuid().replace(/-/g, '').slice(0, 12); } while (used[id]);
    ids[i][0] = id; used[id] = true; changed = true;
  }
  if (changed) s.getRange(2, col, n, 1).setValues(ids);
  return col;
}

function setupSaveLog_(ss) {
  var s = ss.getSheetByName(SAVE_LOG_SHEET);
  if (!s) s = ss.insertSheet(SAVE_LOG_SHEET);
  if (!s.getLastRow()) {
    s.getRange(1, 1, 1, SAVE_LOG_HEADERS.length).setValues([SAVE_LOG_HEADERS])
      .setFontWeight('bold').setBackground('#292929').setFontColor('#ffffff');
    s.setFrozenRows(1);
  }
}

/**
 * The WhatsApp message and its send link down the tab (see INVITE_MESSAGE).
 * The send link opens WhatsApp with the message typed out, to the row's
 * Phone (WhatsApp) number; with no number, WhatsApp asks which chat. It is a
 * link rather than text to copy because Sheets wraps copied multi-line text
 * in quote marks.
 */
function writeMessageFormulas_(s, n, key) {
  var msgCol = headerCol_(s, MESSAGE_HEADER, 280,
    'Each invitation\'s message, written from its row. The wording is INVITE_MESSAGE in the Apps Script code.');
  var sendCol = headerCol_(s, SEND_HEADER, 150,
    'Opens WhatsApp with this invitation\'s message typed out, to the Phone (WhatsApp) number. Type numbers ' +
    'with their country code (+62 …, +66 …); one starting with 0 is read as Indonesian. With no number, ' +
    'WhatsApp asks which chat to send it to.');
  /* Digits only, so "+62 812-…" is 62812…; an international 00 is dropped
     and a leading 0 is read as Indonesia's (62). */
  var digits = 'REGEXREPLACE(' + col_(ICOL.PHONE) + '{r}&"","[^0-9]","")';
  var phone = 'IF(LEFT(' + digits + ',2)="00",MID(' + digits + ',3,30)' +
              ',IF(LEFT(' + digits + ',1)="0","62"&MID(' + digits + ',2,30),' + digits + '))';
  var headers = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0];
  var message = messageFormula_(key, headers.indexOf('Wedding Weekend') + 1);
  var send = '=IF(B{r}="","",HYPERLINK("https://wa.me/"&' + phone + '&"?text="&ENCODEURL(' +
             col_(msgCol) + '{r}),"' + SEND_HEADER + '"))';
  var M = [], S = [];
  for (var i = 0; i < n; i++) {
    var r = i + 2;
    M.push([message.replace(/\{r\}/g, r)]);
    S.push([send.replace(/\{r\}/g, r)]);
  }
  // Clipped, so every row stays one line tall while the cell holds the whole message.
  s.getRange(2, msgCol, n, 1).setFormulas(M).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  s.getRange(2, sendCol, n, 1).setFormulas(S);
}

/** INVITE_MESSAGE as one formula: its text, the row's values, CHAR(10) between lines. */
function messageFormula_(key, weekendCol) {
  var seats = 'IF(D{r}="",2,D{r})';
  var pieces = [];
  INVITE_MESSAGE.forEach(function (line, i) {
    var more = i < INVITE_MESSAGE.length - 1;
    if (line.indexOf('{holy}') === 0) {
      pieces.push('IF(E{r}=TRUE,' + literal_(line.slice(6)) + (more ? '&CHAR(10)' : '') + ',"")');
      return;
    }
    if (line.indexOf('{weekend}') === 0) {
      if (weekendCol) {
        var guide = col_(weekendCol) + '{r}';
        pieces.push('IF(' + guide + '="","",' + literal_(line.slice(9)) +
          '&CHAR(10)&' + guide + '&CHAR(10)&CHAR(10))');
      }
      return;
    }
    line.split(/(\{name\}|\{seats\}|\{link\})/).forEach(function (part) {
      if (part === '{name}') pieces.push('(' + key + ')');
      else if (part === '{seats}') pieces.push(seats + '&IF(' + seats + '=1," seat"," seats")');
      else if (part === '{link}') pieces.push(col_(ICOL.LINK) + '{r}');
      else if (part) pieces.push(literal_(part));
    });
    if (more) pieces.push('CHAR(10)');
  });
  return '=IF(B{r}="","",' + pieces.join('&') + ')';
}

/** A formula string literal. */
function literal_(text) {
  return '"' + String(text).replace(/"/g, '""') + '"';
}

/** Column letters for a column number: 1 → A, 27 → AA. */
function col_(n) {
  var s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}

/** Column of `header`, found by its name; added after the last column when missing. */
function headerCol_(s, header, width, note) {
  var last = s.getLastColumn();
  if (last > 0) {
    var head = s.getRange(1, 1, 1, last).getValues()[0];
    for (var i = 0; i < head.length; i++) {
      if (String(head[i]).trim() === header) return i + 1;
    }
  }
  var col = Math.max(last, IHEADERS.length) + 1;
  ensureSize_(s, 1, col);
  s.getRange(1, col).setValue(header).setNote(note)
   .setFontWeight('bold').setBackground('#292929').setFontColor('#ffffff');
  s.setColumnWidth(col, width);
  return col;
}

/**
 * Put tickboxes down a column without disturbing what is already ticked.
 * insertCheckboxes() is documented as configuring cells rather than preserving
 * their contents, so a re-run of setup() could otherwise clear every Holy
 * Matrimony tick and every Approved wish with nothing to say it happened.
 * Reading first and writing back after is correct whichever way it behaves.
 */
function ensureTickboxColumn_(s, col, n) {
  if (n < 1) return;
  var range = s.getRange(2, col, n, 1);
  var was   = range.getValues();
  range.insertCheckboxes();
  range.setValues(was.map(function (r) { return [r[0] === true]; }));
}

/**
 * Mirrors each invitation's answer into Status, Pax confirmed, Accommodation
 * and Nights, as plain values.
 *
 * These used to be INDEX/MATCH formulas looking the invitation name up in the
 * RSVP tab, which made two independent things agree on a piece of text: the
 * name the sheet rebuilds from "Guest name & Companion name", and the key the
 * web app stored. They did not always agree — the web app cut keys at 80
 * characters and the formula did not, so a long couple's name read
 * "No reply" forever. Matching here puts both sides through keyOf_, so they
 * cannot disagree, and re-reading every RSVP means this repairs itself.
 *
 * An answer is matched through ALL of a row's names — the current
 * "Name & Companion" and everything in Link names — so renaming a row after
 * its link went out cannot detach the answer. Creates the Link names column
 * when it is missing (only setup() and refreshLinks() come through here).
 *
 * Returns what it did about answers that belonged to no row, for the report.
 */
function syncInvitationStatus_(s) {
  s = s || sheet_(INV_SHEET);
  var n = s.getLastRow() - 1;
  if (n < 1) return null;

  var inv = invitationContext_(true, s);
  recordCurrentNames_(inv, n);

  var rsvp = sheet_(RSVP_SHEET);
  var rows = rsvp.getLastRow() > 1
    ? rsvp.getRange(2, 1, rsvp.getLastRow() - 1, HEADERS.length).getValues()
    : [];
  var report = adoptStrayAnswers_(inv, rows, n);

  /* One answer per invitation row. Two RSVP rows can land on the same
     invitation (answered under an old name, then again under the new one,
     before Link names knew both); the most recent one is the answer. */
  var answers = {};
  rows.forEach(function (r) {
    var row = answerRow_(inv, r[COL.KEY - 1], r[COL.INV_ID - 1]);
    if (!row) return;
    var t = timeOf_(r[COL.TIME - 1]);
    if (!answers[row] || t >= answers[row].t) answers[row] = { r: r, t: t };
  });

  var who    = s.getRange(2, ICOL.NAME,  n, 1).getValues();
  var opened = s.getRange(2, ICOL.FIRST, n, 1).getValues();
  var out = [];
  for (var i = 0; i < n; i++) {
    if (!String(who[i][0]).trim()) { out.push(['', '', '', '']); continue; }
    var a = answers[i + 2];
    out.push(a ? mirrorOf_(a.r) : [String(opened[i][0]).trim() ? STATUS.OPENED : STATUS.UNOPENED, '', '', '']);
  }
  s.getRange(2, ICOL.STATUS, n, 4).setValues(out);
  return report;
}

/** Every row's current "Name & Companion" goes into its Link names, once. */
function recordCurrentNames_(inv, n) {
  if (!inv.col) return;
  var who  = inv.s.getRange(2, ICOL.NAME, n, 2).getValues();
  var cell = inv.s.getRange(2, inv.col, n, 1);
  var was  = cell.getValues();
  var out  = [], changed = false;

  for (var i = 0; i < n; i++) {
    var list = splitNames_(was[i][0]);
    var cur  = currentName_(who[i][0], who[i][1]);
    if (cur && !hasName_(list, cur)) { list.push(cur); changed = true; }
    if (cur) inv.lists[i + 2] = list;
    out.push([list.join('\n')]);
  }
  if (changed) cell.setValues(out);
}

/**
 * An RSVP whose name matches no row at all — answered under a name the row no
 * longer has, from before Link names existed. It is given to a row ONLY when
 * that is unambiguous: exactly one row has the same Guest name as the answer's
 * first person, that row has no answer of its own yet, and no other stray
 * answer points at it. Anything short of that is left alone and listed.
 *
 * A link cut short on its way to the guest ("Edrick Heriy" for "Edrick
 * Heriyanto") is matched the same careful way: the answer's name must be the
 * start of exactly ONE invitation's name, and hold a space and 8 characters,
 * so a bare first name never counts.
 */
function adoptStrayAnswers_(inv, rows, n) {
  var answered = {}, strays = [], seen = Object.create(null), unknownIds = {};
  rows.forEach(function (r) {
    var k = keyOf_(r[COL.KEY - 1]);
    if (!k) return;
    var row = answerRow_(inv, k, r[COL.INV_ID - 1]);
    if (row) { answered[row] = true; return; }
    /* "Invitation name" is the same name uncut; the key column stops at 80. */
    var raw = keyOf_(r[COL.NAME - 1]) === k
      ? String(r[COL.NAME - 1]).replace(/\s+/g, ' ').trim()
      : normKey_(r[COL.KEY - 1]);
    if (!seen[k]) { seen[k] = true; strays.push(raw); }
    if (r[COL.INV_ID - 1]) unknownIds[k] = true;
  });

  var byGuest = Object.create(null);
  var names = inv.s.getRange(2, ICOL.NAME, n, 1).getValues();
  for (var i = 0; i < n; i++) {
    var g = keyOf_(names[i][0]);
    if (g) (byGuest[g] = byGuest[g] || []).push(i + 2);
  }

  var claims = {}, report = { linked: [], unlinked: [] };
  strays.forEach(function (raw) {
    if (unknownIds[keyOf_(raw)] || ambiguousName_(inv, raw)) { report.unlinked.push(raw); return; }
    var first = keyOf_(raw.split(/\s+&\s+/)[0]);
    var open  = (byGuest[first] || []).filter(function (r) { return !answered[r]; });
    if (!byGuest[first]) {
      var cut = rowsStartingWith_(inv, raw);
      open = cut.length === 1 && !answered[cut[0]] ? cut : [];
    }
    if (open.length === 1) (claims[open[0]] = claims[open[0]] || []).push(raw);
    else report.unlinked.push(raw);
  });

  Object.keys(claims).forEach(function (row) {
    var list = claims[row];
    if (list.length !== 1) { report.unlinked = report.unlinked.concat(list); return; }
    rememberName_(inv, Number(row), list[0]);
    report.linked.push({ name: list[0], row: Number(row) });
  });
  return report;
}

/** Rows whose current name begins with this one, longer than it (a cut-off link). */
function rowsStartingWith_(inv, raw) {
  var k = keyOf_(raw);
  if (k.length < 8 || k.indexOf(' ') < 0) return [];
  var rows = [];
  inv.current.forEach(function (entry) {
    if (entry.name.length > k.length && entry.name.indexOf(k) === 0 && rows.indexOf(entry.row) < 0) rows.push(entry.row);
  });
  return rows;
}

/** Status..Nights for one RSVP row. */
function mirrorOf_(r) {
  /* A guest who declines keeps their hotel choice in the RSVP tab, so saying
     yes again brings it straight back — but it is not shown here, where the
     hotel list gets read, because nobody should book a room for someone who
     is not coming. */
  if (r[COL.ATTENDING - 1] !== 'Yes') return [STATUS.DECLINED, 0, '', ''];
  return [r[COL.DETAILS_AT - 1] === '' ? STATUS.PENDING : STATUS.ATTENDING,
          r[COL.PAX - 1], r[COL.ACCOM - 1], r[COL.NIGHTS - 1]];
}

/**
 * Invitation numbers are row positions, so inserting or deleting a row in the
 * Invitation tab changes them. The copies kept in RSVP and Guest List are
 * brought back in line here, looked up by invitation name. Nothing ever
 * MATCHES on these numbers — they are only there for reading.
 */
function restampNumbers_() {
  var inv = invitationContext_(false);
  var num = function (k, id) {
    var row = answerRow_(inv, k, id);
    return row ? row - 1 : '';
  };
  var r = sheet_(RSVP_SHEET), n = r.getLastRow() - 1;
  if (n > 0) {
    var replies = r.getRange(2, 1, n, HEADERS.length).getValues();
    r.getRange(2, COL.INVNO, n, 1).setValues(replies.map(function (x) {
      return [num(x[COL.KEY - 1], x[COL.INV_ID - 1])];
    }));
    r.getRange(2, COL.INV_ID, n, 1).setValues(replies.map(function (x) {
      var row = answerRow_(inv, x[COL.KEY - 1], x[COL.INV_ID - 1]);
      return [x[COL.INV_ID - 1] || (row ? inv.rowIds[row] : '')];
    }));
  }
  var g = sheet_(GLIST_SHEET), m = g.getLastRow() - 1;
  if (m > 0) {
    var guests = g.getRange(2, 1, m, GLHEADERS.length).getValues();
    g.getRange(2, GLCOL.INVNO, m, 1).setValues(guests.map(function (x) {
      return [num(x[GLCOL.INVNAME - 1], x[GLCOL.INV_ID - 1])];
    }));
    g.getRange(2, GLCOL.INV_ID, m, 1).setValues(guests.map(function (x) {
      var row = answerRow_(inv, x[GLCOL.INVNAME - 1], x[GLCOL.INV_ID - 1]);
      return [x[GLCOL.INV_ID - 1] || (row ? inv.rowIds[row] : '')];
    }));
  }
}

/**
 * Re-run after INSERTING invitation rows, or any time something looks wrong.
 * Re-lays the number and link formulas, extends the tickboxes, records each
 * row's current name in Link names, re-reads every RSVP to repair
 * Status..Nights (linking answers that came in under an older name when that
 * is certain), refreshes the invitation numbers copied into RSVP and Guest
 * List, creates the Opens log if missing, and rebuilds the Dashboard.
 */
function refreshLinks() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var report = withLock_(function () {
    SpreadsheetApp.flush();
    setupOpensLog_(ss);
    var r = writeInvitationFormulas_(sheet_(INV_SHEET));
    restampNumbers_();
    setupDashboard_(ss);
    return r;
  });
  var more = reportText_(report);
  // Outside the lock: the dialog waits for a click, and guests must not.
  if (more) {
    Logger.log(more);
    try { SpreadsheetApp.getUi().alert(more.trim()); } catch (err) { /* not run from the sheet */ }
  }
  return 'Links, numbers and statuses refreshed.' + more;
}

/** Answers that belong to no row, in words — '' when there are none. */
function reportText_(report) {
  if (!report || (!report.linked.length && !report.unlinked.length)) return '';
  var msg = '';
  if (report.linked.length) {
    msg += '\n\nLinked ' + report.linked.length + ' answer(s) that came in under an older or cut-off name:\n' +
      report.linked.map(function (x) {
        return '  • "' + x.name + '" → invitation no. ' + (x.row - 1);
      }).join('\n') +
      '\n(Their name was added to that row\'s Link names. Wrong? Delete it there and run refreshLinks() again.)';
  }
  if (report.unlinked.length) {
    msg += '\n\nAnswers not linked to any invitation (someone without a personal ' +
      'link, a test, or a name no row has any more):\n' +
      report.unlinked.map(function (x) { return '  • "' + x + '"'; }).join('\n') +
      '\n(To link one, type that exact name into the right row\'s Link names cell, then run refreshLinks() again. Test answers can simply be deleted from the RSVP tab.)';
  }
  return msg;
}

/** Rebuild the Dashboard alone — it holds no data, only counts. */
function refreshDashboard() {
  return withLock_(function () {
    setupDashboard_(SpreadsheetApp.getActiveSpreadsheet());
    return 'Dashboard rebuilt.';
  });
}

/**
 * ONE-TIME REPAIR — run if RSVPs ever land at row 1001+. Compacts real
 * responses up to row 2. Approved states are preserved.
 */
function fixRows() {
  return withLock_(function () {
    var s = sheet_(RSVP_SHEET);
    var last = s.getLastRow();
    if (last < 2) return 'Nothing to fix — no responses yet.';
    var width = Math.max(s.getLastColumn(), HEADERS.length);
    var data = s.getRange(2, 1, last - 1, width).getValues()
                .filter(function (r) { return String(r[COL.KEY - 1]).trim() !== ''; });
    var below = s.getRange(2, 1, s.getMaxRows() - 1, width);
    below.clearContent();
    below.clearDataValidations();
    if (data.length) {
      s.getRange(2, 1, data.length, width).setValues(data);
      ensureTickboxColumn_(s, COL.APPROVED, data.length);
    }
    CacheService.getScriptCache().remove('wishes');
    return 'Fixed — ' + data.length + ' response(s) now start at row 2.';
  });
}

/* ═══════════════ WEB APP: receive from the website ═══════════════ */

/** setup() must add these headers before the deployed code writes their columns. */
function dietSchemaReady_() {
  try {
    return sheet_(RSVP_SHEET).getRange(1, COL.DIETS).getValue() === HEADERS[COL.DIETS - 1] &&
           sheet_(GLIST_SHEET).getRange(1, GLCOL.DIET).getValue() === GLHEADERS[GLCOL.DIET - 1];
  } catch (err) { return false; }
}

function welcomeDinnerSchemaReady_() {
  try {
    return sheet_(RSVP_SHEET).getRange(1, COL.WELCOME).getValue() === HEADERS[COL.WELCOME - 1] &&
           sheet_(GLIST_SHEET).getRange(1, GLCOL.WELCOME).getValue() === GLHEADERS[GLCOL.WELCOME - 1];
  } catch (err) { return false; }
}

function doPost(e) {
  /* The site posts form fields; a JSON body is accepted too. Both reach here
     as the same object, so any copy of the page — old or new — is heard. */
  var p;
  try { p = JSON.parse(e.postData.contents); } catch (err) { p = null; }
  if (!p || typeof p !== 'object') p = (e && e.parameter) || {};
  /* Keep answer writes serialized, but do not let opening logs wait in the
     same queue for 30 seconds. A busy reply is retryable, not a lost RSVP. */
  var lock = LockService.getScriptLock();
  var acquired = false, result;
  try { acquired = lock.tryLock(p.action === 'open' || p.action === 'weekendOpen' ? 1 : 5000); } catch (err) {}
  if (!acquired) {
    result = { ok: false, error: 'busy', retryable: true };
    logSaveError_(p, result);
    return json_(result);
  }
  try {
    if (requestSeen_(p)) result = { ok: true, duplicate: true };
    else if (p.action === 'rsvp') result = handleRsvp_(p);
    else if (p.action === 'details') result = handleDetails_(p);
    else if (p.action === 'open') result = handleOpen_(p);
    else if (p.action === 'weekendOpen') result = handleWeekendOpen_(p);
    else result = { ok: false, error: 'unknown_action' };
    // Commit before releasing the lock or acknowledging a retry.
    SpreadsheetApp.flush();
    if (result.ok) rememberRequest_(p);
  } catch (err) {
    result = { ok: false, error: String(err).slice(0, 140), retryable: true };
  } finally {
    lock.releaseLock();
  }
  if (!result.ok) logSaveError_(p, result);
  return json_(result);
}

function handleRsvp_(p) {
  if (!dietSchemaReady_() || !welcomeDinnerSchemaReady_() || !saveSchemaReady_()) return { ok: false, error: 'setup_required' };
  if (!/^(yes|attend|true|no|decline|false)$/i.test(String(p.attending)))
    return { ok: false, error: 'attendance_required' };
  var inv = invitationContext_(false), identity = resolveInvitation_(inv, p);
  if (!identity.row) return { ok: false, error: identity.error };
  var key = identity.key;

  var a = answerFrom_(p, key, false);
  a.name = identity.name; a.invNo = identity.row - 1; a.invId = identity.id;
  a.requestId = saveId_(p.requestId);
  if (a.yes && (a.pax > inv.seats[identity.row] || a.guests.length > inv.seats[identity.row]))
    return { ok: false, error: 'too_many_guests' };
  if (String(p.partial) !== 'true' && a.welcomeDinner !== null &&
      a.welcomeDinner.some(function (v) { return !v; })) {
    return { ok: false, error: 'welcome_dinner_required' };
  }
  /* One read of the Invitation tab gives every name each invitation answers
     to, so an answer under a name the row no longer has still finds it. */
  var invRow = identity.row;

  var sheet = sheet_(RSVP_SHEET);
  var row = findRsvpRow_(rsvpRows_(sheet), key, inv, identity.id);
  if (saveAlreadyDone_(sheet, row, a.requestId)) return { ok: true, duplicate: true };
  // Resolve and retain a shortened legacy name BEFORE syncing aliases.
  rememberName_(inv, invRow, key);
  var w = writeAnswer_(sheet, row, a);
  // An old copy of the page sends no names; keep what an earlier answer gave.
  if (a.guests.length || !a.yes) {
    var aligned = syncGuestList_(a.invNo, key, a.guests, a.diets, a.welcomeDinner, inv, a.invId);
    if (a.yes && a.diets === null) sheet.getRange(w.row, COL.DIETS).setValue(aligned.diets.join('\n'));
    if (a.yes && a.welcomeDinner === null) sheet.getRange(w.row, COL.WELCOME).setValue(aligned.welcomeDinner.join('\n'));
  }
  writeMirror_(invRow, w.values);
  acknowledgeSave_(sheet, w.row, a);
  CacheService.getScriptCache().remove('wishes');
  return { ok: true, stage2: a.yes };
}

function handleDetails_(p) {
  if (!dietSchemaReady_() || !welcomeDinnerSchemaReady_() || !saveSchemaReady_()) return { ok: false, error: 'setup_required' };
  var inv = invitationContext_(false), identity = resolveInvitation_(inv, p);
  if (!identity.row) return { ok: false, error: identity.error };
  var key = identity.key;

  var a = answerFrom_(p, key, true);
  a.name = identity.name; a.invNo = identity.row - 1; a.invId = identity.id;
  a.requestId = saveId_(p.requestId);
  if (a.pax > inv.seats[identity.row] || a.guests.length > inv.seats[identity.row])
    return { ok: false, error: 'too_many_guests' };
  if (a.welcomeDinner !== null && a.welcomeDinner.some(function (v) { return !v; })) {
    return { ok: false, error: 'welcome_dinner_required' };
  }

  var ritzDefault = !!inv.ritzDefault[identity.row];
  var accommodationCode = ritzDefault ? 'ritzDefault' : String(p.accommodation);
  var accom = ACCOM_LABELS[accommodationCode] || '';
  if (!accom) return { ok: false, error: 'accommodation_required' };

  var nights = '';
  if (accommodationCode === 'provided' || accommodationCode === 'ritzDefault') {
    nights = parseInt(p.nights, 10);
    if (ritzDefault && !(nights >= 1 && nights <= HOSTED_NIGHTS)) nights = HOSTED_NIGHTS;
    if (!(nights >= 1 && nights <= HOSTED_NIGHTS)) return { ok: false, error: 'nights_required' };
  } else if (String(p.accommodation) === 'upgrade') { // accept older open pages
    nights = parseInt(p.nights, 10);
    if (!(nights >= 1 && nights <= 30)) return { ok: false, error: 'nights_required' };
  }

  var arrival = /^\d{4}-\d{2}-\d{2}$/.test(String(p.arrival)) ? String(p.arrival) : '';
  var hour = String(p.arrivalHour == null ? '' : p.arrivalHour);
  if (arrival && /^([01]?\d|2[0-3])$/.test(hour)) {
    arrival += ' ' + ('0' + hour).slice(-2) + ':00';   // 24h, minutes always :00
  }

  var invRow = identity.row;
  var sheet = sheet_(RSVP_SHEET);
  var row = findRsvpRow_(rsvpRows_(sheet), key, inv, identity.id);
  if (saveAlreadyDone_(sheet, row, a.requestId)) return { ok: true, duplicate: true };
  rememberName_(inv, invRow, key);
  if (!row || sheet.getRange(row, COL.ATTENDING).getValue() !== 'Yes' || a.guests.length) {
    /* The final form carries the full answer, including welcome dinner, so
       a lost first post can also recover an EDIT to an existing Yes row.
       Older details posts with no guest names keep the earlier answer. */
    row = writeAnswer_(sheet, row, a).row;
    if (a.guests.length) {
      var aligned = syncGuestList_(a.invNo, key, a.guests, a.diets, a.welcomeDinner, inv, a.invId);
      if (a.diets === null) sheet.getRange(row, COL.DIETS).setValue(aligned.diets.join('\n'));
      if (a.welcomeDinner === null) sheet.getRange(row, COL.WELCOME).setValue(aligned.welcomeDinner.join('\n'));
    }
    CacheService.getScriptCache().remove('wishes');
  }

  sheet.getRange(row, COL.ACCOM, 1, 4).setValues([[accom, nights, arrival, new Date()]]);
  writeMirror_(invRow, sheet.getRange(row, 1, 1, HEADERS.length).getValues()[0]);
  acknowledgeSave_(sheet, row, a);
  return { ok: true };
}

function saveSchemaReady_() {
  var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(RSVP_SHEET);
  if (!s) return false;
  var h = s.getRange(1, COL.INV_ID, 1, 3).getValues()[0];
  var g = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(GLIST_SHEET);
  return h[0] === HEADERS[COL.INV_ID - 1] && h[1] === HEADERS[COL.SAVE_ID - 1] &&
    h[2] === HEADERS[COL.SAVE_HISTORY - 1] && !!g &&
    g.getRange(1, GLCOL.INV_ID).getValue() === GLHEADERS[GLCOL.INV_ID - 1];
}

function saveAlreadyDone_(s, row, id) {
  if (!row || !id) return false;
  var v = s.getRange(row, COL.SAVE_ID, 1, 2).getValues()[0];
  return v[0] === id || String(v[1] || '').split('\n').indexOf(id) >= 0;
}
function acknowledgeSave_(s, row, a) {
  var history = String(s.getRange(row, COL.SAVE_HISTORY).getValue() || '').split('\n').filter(String);
  if (a.requestId && history.indexOf(a.requestId) < 0) history.push(a.requestId);
  s.getRange(row, COL.INV_ID, 1, 3).setValues([[a.invId, a.requestId, history.slice(-40).join('\n')]]);
}

function saveId_(id) {
  id = String(id || '');
  return /^[a-zA-Z0-9_-]{8,80}$/.test(id) ? id : '';
}

/** Retries of an already committed request cannot overwrite a later edit.
 * The row's Last save ID is also a persistent acknowledgement for read-back. */
function requestSeen_(p) {
  var id = saveId_(p.requestId);
  return !!id && CacheService.getScriptCache().get('save:' + id) === requestIdentity_(p);
}
function requestIdentity_(p) {
  return String(p.action) + '|' + String(p.id || normKey_(p.key || p.name));
}
function rememberRequest_(p) {
  var id = saveId_(p.requestId);
  if (id) CacheService.getScriptCache().put('save:' + id, requestIdentity_(p), 3600);
}
function logSaveError_(p, result) {
  if (p.action !== 'rsvp' && p.action !== 'details') return;
  try {
    var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SAVE_LOG_SHEET);
    if (s) s.appendRow([wib_(new Date()), safeText_(p.action),
      safeText_(clean_(p.key || p.name, 120)), safeText_(clean_(p.id, 80)),
      safeText_(saveId_(p.requestId)), p.action === 'details' ? 'Yes' : safeText_(clean_(p.attending, 10)),
      p.attending === 'no' ? 0 : parseInt(p.pax, 10) || '', safeText_(result.error), !!result.retryable]);
  } catch (err) {}
}

/** The answer a post carries, cleaned. `forceYes` for a details post. */
function answerFrom_(p, key, forceYes) {
  var yes = forceYes || /^(yes|attend|true)$/i.test(String(p.attending));
  var guests = yes ? guestsFrom_(p.guests) : [];
  var diets = yes ? dietsFrom_(p.diets, guests.length) : [];
  var welcomeDinner = yes ? welcomeDinnerFrom_(p.welcomeDinner, guests.length) : [];
  return {
    key: key,
    name: clean_(p.name, 120) || key,
    yes: yes,
    guests: guests,
    diets: diets,
    welcomeDinner: welcomeDinner,
    pax: yes ? Math.max(1, Math.min(20, parseInt(p.pax, 10) || guests.length || 1)) : 0,
    wishes: clean_(p.wishes, 500),
    replaceWishes: String(p.replaceWishes) === 'true'
  };
}

/** Guest names from a post: an array (JSON body) or a JSON string (form field). */
function guestsFrom_(g) {
  if (typeof g === 'string') {
    var s = g.trim();
    if (s.charAt(0) === '[') { try { g = JSON.parse(s); } catch (err) { g = []; } }
    else g = s ? s.split('\n') : [];
  }
  if (!Array.isArray(g)) return [];
  return g.map(function (n) { return clean_(n, 120).replace(/\s+/g, ' '); })
          .filter(String).slice(0, 20);
}

/** One dietary choice per guest. null means an older page sent no diet field. */
function dietsFrom_(raw, count) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') {
    var s = raw.trim();
    if (s.charAt(0) === '[') { try { raw = JSON.parse(s); } catch (err) { raw = []; } }
    else raw = s ? s.split('\n') : [];
  }
  if (!Array.isArray(raw)) raw = [];
  var choices = { none:'None', halal:'Halal', vegetarian:'Vegetarian' };
  var out = [];
  for (var i = 0; i < count; i++) {
    var code = String(raw[i] || 'none').trim().toLowerCase();
    out.push(choices[code] || 'None');
  }
  return out;
}

/** Blank means unanswered, not declined. Older pages send no field (null). */
function welcomeDinnerFrom_(raw, count) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') {
    var s = raw.trim();
    if (s.charAt(0) === '[') { try { raw = JSON.parse(s); } catch (err) { raw = []; } }
    else raw = s ? s.split('\n') : [];
  }
  if (!Array.isArray(raw)) raw = [];
  var out = [];
  for (var i = 0; i < count; i++) {
    var code = String(raw[i] || '').trim().toLowerCase();
    out.push(code === 'yes' ? 'Yes' : code === 'no' ? 'No' : '');
  }
  return out;
}

/**
 * Writes an answer into the invitation's RSVP row — one read and one write
 * for an existing row, an append for a new one. Details (hotel, nights,
 * arrival) are carried through untouched. An edited wish goes back to
 * unapproved, so new text never reaches the wall unreviewed. New pages can
 * explicitly clear a wish; an empty box from an older page keeps it.
 * Guest names are stored one per line, so a name
 * with a comma in it ("John Doe, Jr.") comes back whole. Diets use matching
 * lines, as do welcome-dinner choices; absent fields keep earlier choices. The key becomes the
 * name just used, for a row first answered under an older name.
 */
function writeAnswer_(sheet, row, a) {
  var v;
  if (row) {
    v = sheet.getRange(row, 1, 1, HEADERS.length).getValues()[0];
    // Hotel values remain available as defaults, but changing from a decline
    // to attendance (or changing the party size) needs final confirmation.
    if (a.yes && (v[COL.ATTENDING - 1] !== 'Yes' || Number(v[COL.PAX - 1]) !== a.pax))
      v[COL.DETAILS_AT - 1] = '';
    v[COL.TIME - 1] = new Date();
    v[COL.KEY - 1] = a.key;
    v[COL.NAME - 1] = a.name;
    v[COL.ATTENDING - 1] = a.yes ? 'Yes' : 'No';
    v[COL.PAX - 1] = a.pax;
    if ((a.wishes || a.replaceWishes) && a.wishes !== String(v[COL.WISHES - 1])) {
      v[COL.WISHES - 1] = a.wishes;
      v[COL.APPROVED - 1] = false;
    }
    v[COL.APPROVED - 1] = v[COL.APPROVED - 1] === true;
    v[COL.INVNO - 1] = a.invNo;
    v[COL.INV_ID - 1] = a.invId || '';
    v[COL.SAVE_ID - 1] = ''; // acknowledged only after every dependent write succeeds
    if (a.guests.length || !a.yes) v[COL.GUESTS - 1] = a.guests.join('\n');
    if (a.diets !== null) v[COL.DIETS - 1] = a.diets.join('\n');
    if (a.welcomeDinner !== null) v[COL.WELCOME - 1] = a.welcomeDinner.join('\n');
    sheet.getRange(row, 1, 1, HEADERS.length).setValues([v]);
  } else {
    v = [new Date(), a.key, a.name, a.yes ? 'Yes' : 'No', a.pax, a.wishes, false,
         '', '', '', '', a.invNo, a.guests.join('\n'), a.diets === null ? '' : a.diets.join('\n'),
         a.welcomeDinner === null ? '' : a.welcomeDinner.join('\n'), a.invId || '', '', ''];
    row = appendRsvpRow_(sheet, v);
  }
  return { row: row, values: v };
}

function appendRsvpRow_(sheet, v) {
  sheet.appendRow(v);
  var row = sheet.getLastRow();
  // checkbox added per row: pre-filling the column pushes new rows to 1001
  sheet.getRange(row, COL.APPROVED).insertCheckboxes().setValue(false);
  return row;
}

/**
 * Replaces this invitation's rows in the Guest List with the names just
 * submitted — matched by Invitation ID, with names/Link names for old rows
 * that have no ID yet. The block stays where it was, and every
 * column beyond the standard eight (a Table or Room column you add)
 * travels with its person: same name first, else the same position, so a
 * corrected spelling keeps its table. Someone who switches from yes to no
 * drops off the list.
 */
function syncGuestList_(invNo, invKey, names, diets, welcomeDinner, inv, invId) {
  var s = sheet_(GLIST_SHEET);
  var last = s.getLastRow();
  var width = Math.max(s.getLastColumn(), GLHEADERS.length);
  var rows = last > 1 ? s.getRange(2, 1, last - 1, width).getValues() : [];
  var myRow = invId ? inv.ids[invId] || 0 : rowOf_(inv, invKey);
  invId = invId || (myRow && inv.rowIds[myRow]) || '';

  var before = [], mine = [], after = [];
  rows.forEach(function (r) {
    if (!r.some(hasData_)) return;                               // drop blank rows
    var theirs = r[GLCOL.INVNAME - 1];
    var same = r[GLCOL.INV_ID - 1]
      ? !!invId && r[GLCOL.INV_ID - 1] === invId
      : !!myRow && resolveInvitation_(inv, { key: theirs }).row === myRow;
    if (same) mine.push(r);
    else (mine.length ? after : before).push(r);
  });
  // A decline with no existing attendees needs no rewrite of everyone else's
  // Guest List. Avoid several slow Sheet calls inside the RSVP lock.
  if (!names.length && !mine.length) return { diets: [], welcomeDinner: [] };

  var now = wib_(new Date());
  var used = [];
  var fresh = names.map(function (n, i) {
    var from = -1, j;
    for (j = 0; j < mine.length; j++) {
      if (!used[j] && keyOf_(mine[j][GLCOL.GUEST - 1]) === keyOf_(n)) { from = j; break; }
    }
    if (from < 0 && i < mine.length && !used[i]) from = i;
    if (from >= 0) used[from] = true;
    var diet = diets === null ? (from >= 0 ? mine[from][GLCOL.DIET - 1] : '') : diets[i];
    var dinner = welcomeDinner === null ? (from >= 0 ? mine[from][GLCOL.WELCOME - 1] : '') : welcomeDinner[i];
    var row = ['', n, invNo, invKey, now, diet || '', dinner || '', invId];
    for (j = GLHEADERS.length; j < width; j++) row.push(from >= 0 ? mine[from][j] : '');
    return row;
  });

  var out = before.concat(fresh, after);
  numberGuestList_(out);
  // One clearContent plus one setValues, not a deleteRow per moved name.
  if (rows.length) s.getRange(2, 1, rows.length, width).clearContent();
  if (out.length) s.getRange(2, 1, out.length, width).setValues(out);
  return {
    diets: fresh.map(function (r) { return r[GLCOL.DIET - 1]; }),
    welcomeDinner: fresh.map(function (r) { return r[GLCOL.WELCOME - 1]; })
  };
}

/** Numbers the people on the list 1, 2, 3 … (rows without a name get none). */
function numberGuestList_(rows) {
  var n = 0;
  rows.forEach(function (r) { r[GLCOL.NO - 1] = String(r[GLCOL.GUEST - 1]).trim() ? ++n : ''; });
}

// Issued only by a successful guide lookup. The browser supplies no log data.
function handleWeekendOpen_(p) {
  var visit = saveId_(p.requestId);
  var saved = visit && CacheService.getScriptCache().get('guide:' + visit);
  if (!saved) return { ok: true, tracked: false };
  var log = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(WEEKEND_LOG);
  if (!log || !log.getLastRow()) return { ok: false, error: 'setup_required' };
  var visits = log.getRange(1, 5, log.getLastRow(), 1).getValues();
  if (visits[0][0] !== 'Visit ID') return { ok: false, error: 'setup_required' };
  if (visits.some(function (r) { return r[0] === visit; })) return { ok: true, duplicate: true };
  var party = JSON.parse(saved);
  log.appendRow([new Date(), party.number, safeText_(party.name), 'inv:' + party.id, visit]);
  return { ok: true, tracked: true };
}

function handleOpen_(p) {
  var inv = invitationContext_(false);
  var identity = resolveInvitation_(inv, p);
  var row = identity.row, key = identity.key || normKey_(p.key);

  /* Logged BEFORE the no-match return: a visit under a name that matches no
     invitation is exactly the one worth seeing. */
  logOpen_(inv.s, row, clean_(p.key, 120), clean_(p.link, 500));
  if (!row) return { ok: true, tracked: false };      // not on the list — ignored

  /* Status..Opens is one contiguous block, so the whole update is a single
     read and a single write. */
  var s = inv.s;
  var span = ICOL.OPENS - ICOL.STATUS + 1;
  var v = s.getRange(row, ICOL.STATUS, 1, span).getValues()[0];
  var at = function (col) { return col - ICOL.STATUS; };

  var now = wib_(new Date());
  if (!stamp_(v[at(ICOL.FIRST)])) v[at(ICOL.FIRST)] = now;
  v[at(ICOL.LAST)]  = now;
  v[at(ICOL.OPENS)] = (parseInt(v[at(ICOL.OPENS)], 10) || 0) + 1;
  // Only a row that has not answered moves to "Opened".
  var state = String(v[at(ICOL.STATUS)]).trim();
  if (!state || state === STATUS.UNOPENED) v[at(ICOL.STATUS)] = STATUS.OPENED;

  s.getRange(row, ICOL.STATUS, 1, span).setValues([v]);
  /* The link this guest actually holds, proven by their opening it. Kept so
     that renaming the row afterwards cannot detach their answer. */
  rememberName_(inv, row, key);
  return { ok: true, tracked: true };
}

/**
 * One row in the Opens log for this visit. Silent on any failure, and does
 * nothing until setup()/refreshLinks() has created the tab — so deploying
 * this before that step changes nothing at all.
 */
function logOpen_(s, row, name, link) {
  try {
    var log = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(OLOG_SHEET);
    if (!log) return;
    var f = linkFlags_(link);
    log.appendRow([
      wib_(new Date()),
      row ? row - 1 : '',
      safeText_(name),
      f ? pageShown_(f) : '(link not sent)',
      f ? linkCheck_(s, row, f) : '?',
      safeText_(link)
    ]);
  } catch (err) { /* bookkeeping only — never fail a visit over it */ }
}

/**
 * Reads the link exactly the way the site does: URLSearchParams (first value
 * wins, "+" is a space), then `to` decoded once more; max that is not a
 * positive number leaves the page's default of 2. null when the page did not
 * send one (an older copy of the site).
 */
function linkFlags_(link) {
  link = String(link == null ? '' : link).split('#')[0];
  if (!link) return null;
  var params = Object.create(null);
  var q = link.indexOf('?') < 0 ? '' : link.slice(link.indexOf('?') + 1);
  q.split('&').forEach(function (kv) {
    if (!kv) return;
    var j = kv.indexOf('=');
    var k = decode_(j < 0 ? kv : kv.slice(0, j));
    var v = decode_(j < 0 ? '' : kv.slice(j + 1));
    if (!(k in params)) params[k] = v;
  });
  var to = String(params.to || '');
  try { to = decodeURIComponent(to); } catch (err) { /* the site keeps it as is */ }
  var max = parseInt(params.max, 10);
  return { to: to.trim(), max: max > 0 ? max : 2, hm: params.hm === '1' };
}

function decode_(s) {
  s = String(s).replace(/\+/g, ' ');
  try { return decodeURIComponent(s); } catch (err) { return s; }
}

/** What that link puts on screen, in the couple's words. */
function pageShown_(f) {
  return 'RSVP, up to ' + f.max + (f.hm ? ' + Holy Matrimony' : '');
}

/**
 * "Yes" when the link opened would still be the link in column F today;
 * otherwise what the row says NOW that the guest's page does not.
 */
function linkCheck_(s, row, f) {
  if (!row || !s) return 'No — no invitation has this name';
  var v = s.getRange(row, ICOL.NAME, 1, 4).getValues()[0];   // name, companion, seats, Holy Matrimony
  var diffs = [];
  var hm = v[3] === true;
  var seats = parseInt(v[2], 10);
  if (!(seats > 0)) seats = 2;
  if (hm !== f.hm)       diffs.push(hm ? 'Holy Matrimony on' : 'Holy Matrimony off');
  if (seats !== f.max)   diffs.push('up to ' + seats);
  var cur = currentName_(v[0], v[1]);
  if (keyOf_(cur) !== keyOf_(f.to)) diffs.push('name "' + cur + '"');
  return diffs.length ? 'No — Sheet now: ' + diffs.join(', ') : 'Yes';
}

/** Guest-supplied text written as text, never run as a formula. */
function safeText_(v) {
  v = String(v == null ? '' : v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

/* ═══════════════ WEB APP: data back to the website ═══════════════ */

function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.action === 'wishes') return json_(getWishes_());
    if (p.action === 'status') return json_(getStatus_(p.key, p.id, p.weekend === '1'));
    if (p.action === 'features') return json_({ ok: true, dietaryChoices: dietSchemaReady_(),
                                               customArrangements: dietSchemaReady_(),
                                               welcomeDinnerRsvp: dietSchemaReady_() && welcomeDinnerSchemaReady_(),
                                               partialRsvp: dietSchemaReady_() && welcomeDinnerSchemaReady_(),
                                               invitationIds: saveSchemaReady_(),
                                               saveAcknowledgements: saveSchemaReady_() });
    return json_({ ok: true, service: 'jv-rsvp' });
  } catch (err) {
    return json_({ ok: false, error: String(err).slice(0, 140) });
  }
}

/** The name on a wish is the invitation name — guests never type one. */
function getWishes_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('wishes');
  if (hit) return JSON.parse(hit);

  var sheet = sheet_(RSVP_SHEET);
  var last = sheet.getLastRow();
  var out = [];
  if (last > 1) {
    var vals = sheet.getRange(2, 1, last - 1, HEADERS.length).getValues();
    for (var i = vals.length - 1; i >= 0; i--) {          // newest first
      var r = vals[i];
      if (r[COL.APPROVED - 1] === true && String(r[COL.WISHES - 1]).trim()) {
        out.push({ n: String(r[COL.NAME - 1]).slice(0, 80),
                   t: String(r[COL.WISHES - 1]).slice(0, 500) });
        if (out.length >= 100) break;
      }
    }
  }
  var payload = { ok: true, wishes: out };
  cache.put('wishes', JSON.stringify(payload), 60);       // 1-minute cache
  return payload;
}

function getStatus_(rawKey, id, weekend) {
  var key = normKey_(rawKey);
  var inv = invitationContext_(false);
  var identity = resolveInvitation_(inv, { key: rawKey, id: id });
  var invite = identity.row ? {
    // A name-only lookup must never turn into a link that unlocks a room.
    id: id ? identity.id : '', name: identity.name,
    maxGuests: inv.seats[identity.row], holyMatrimony: inv.holy[identity.row],
    ritzCarltonDefault: !!inv.ritzDefault[identity.row]
  } : null;
  if (!identity.row) return { ok: true, found: false, invitationError: identity.error };
  var sheet = sheet_(RSVP_SHEET);
  var rows = rsvpRows_(sheet);
  var row = findRsvpRow_(rows, identity.key || key, inv, identity.id);
  if (!row) return { ok: true, found: false, invite: invite, invitationError: identity.error };

  // The guide only needs the matched row. The invitation also needs formatted arrival times.
  var v = weekend ? rows[row - 2] : sheet.getRange(row, 1, 1, HEADERS.length).getDisplayValues()[0];
  var accomCode = '';
  for (var c in ACCOM_LABELS) if (ACCOM_LABELS[c] === v[COL.ACCOM - 1]) accomCode = c;
  var status = {
    ok: true, found: true,
    invite: invite, requestId: v[COL.SAVE_ID - 1],
    name: v[COL.NAME - 1],
    invitation: v[COL.INVNO - 1],
    attending: v[COL.ATTENDING - 1],
    pax: parseInt(v[COL.PAX - 1], 10) || 0,
    guests: String(v[COL.GUESTS - 1]).split('\n')
      .map(function (n) { return n.trim(); }).filter(String),
    diets: String(v[COL.DIETS - 1]).split('\n')
      .map(function (d) { return d.trim().toLowerCase(); }),
    welcomeDinner: String(v[COL.WELCOME - 1]).split('\n')
      .map(function (v) { return v.trim().toLowerCase(); }),
    wishes: v[COL.WISHES - 1],
    accommodation: accomCode,
    nights: v[COL.NIGHTS - 1],
    arrival: v[COL.ARRIVAL - 1],
    detailsDone: v[COL.DETAILS_AT - 1] !== ''
  };
  return weekend ? weekendStatus_(status, inv, identity.row) : status;
}

/* The guide reads the confirmed invitation in one request. Never attach room
 * data to the invitation's regular status reply, which is cached on devices. */
function weekendStatus_(status, inv, row) {
  if (!status.detailsDone || status.attending !== 'Yes') return { ok: true, found: false };
  var guide = {
    ok: true, found: true, attending: 'Yes', detailsDone: true,
    invite: { name: status.invite.name, holyMatrimony: status.invite.holyMatrimony,
              ritzCarltonDefault: status.invite.ritzCarltonDefault },
    accommodation: status.accommodation
  };
  var dinner = status.welcomeDinner;
  if (dinner.length === status.pax && dinner.every(function (v) { return v === 'yes' || v === 'no'; })) {
    guide.dinner = dinner.indexOf('yes') !== -1;
    if (status.invite.id && guide.dinner && dinner.indexOf('no') !== -1) {
      guide.dinnerGuests = status.guests.filter(function (_, i) { return dinner[i] === 'yes'; });
    }
  }
  if (status.invite.id && !guide.invite.ritzCarltonDefault &&
      (guide.accommodation === 'provided' || guide.accommodation === 'custom')) {
    // A missing hotel file must not take the itinerary or the RSVP offline.
    try { guide.rooms = weekendRooms_(inv, row, status.guests); }
    catch (err) { guide.rooms = []; }
  }
  // A status request alone is not an open. Let the visible page acknowledge it.
  var id = inv.rowIds[row];
  if (id && inv.ids[id] === row) {
    try {
      var visit = Utilities.getUuid();
      CacheService.getScriptCache().put('guide:' + visit,
        JSON.stringify({ id: id, number: row - 1, name: inv.names[row] }), 1800);
      guide.visit = visit;
    } catch (err) { /* Bookkeeping must never block the guide. */ }
  }
  return guide;
}

function roomName_(name) {
  return String(name || '').normalize('NFC').trim().toLowerCase()
    .replace(/\s+/g, ' ').replace(/^(?:(?:mr|mrs|ms|miss|dr|bapak|ibu|bpk)\.? )+/, '');
}

/* The rooming sheet and any approved spelling corrections are configured in
 * Script Properties, never in the public site or in request parameters. */
function weekendRooms_(inv, row, guests) {
  var config = JSON.parse(PropertiesService.getScriptProperties().getProperty('WEEKEND_ROOMS') || '{}');
  if (!config.spreadsheetId) return [];
  var book = SpreadsheetApp.openById(config.spreadsheetId);
  var sheet = book.getSheetByName(config.tab);
  var last = sheet && sheet.getLastRow();
  if (!last || last < 3) return [];
  // Only the guest names, extra bed and dates. Room numbers and notes stay private.
  var rows = sheet.getRange(2, 3, last - 1, 5).getValues();
  var headers = rows.shift().map(function (h) { return String(h).trim().toUpperCase(); });
  if (headers.join('|') !== 'NAME #1|NAME #2|EXTRA BED|CHECK IN|CHECK OUT') return [];
  var tz = book.getSpreadsheetTimeZone();
  var days = Object.create(null); // Shared check-in dates within this request only.
  function day(value) {
    if (Object.prototype.toString.call(value) !== '[object Date]') return NaN;
    var time = value.getTime();
    if (time in days) return days[time];
    var stamp = Utilities.formatDate(value, tz, 'yyyyMMdd');
    var year = Number(stamp.slice(0, 4));
    days[time] = year === 2027 || year === config.sourceYear ? Number(stamp.slice(4)) : NaN;
    return days[time];
  }
  var rooms = rows.filter(function (r) {
    var start = day(r[3]), end = day(r[4]);
    return start < 110 && end > 108 && end > start;
  }).map(function (r) {
    return r.slice(0, 3).map(function (n) { return typeof n === 'string' ? n.trim() : ''; })
      .filter(function (n) { return n && !/^(?:-|—|tbd|tbc|n\/?a|yes|no|extra bed)$/i.test(n); });
  });
  return matchWeekendRooms_(inv.names, row, guests, rooms, config.aliases || []);
}

function matchWeekendRooms_(invitations, row, guests, rooms, aliases) {
  var corrections = Object.create(null), owners = Object.create(null), counts = Object.create(null);
  aliases.forEach(function (pair) { corrections[roomName_(pair[0])] = roomName_(pair[1]); });
  function key(name) {
    var normalized = roomName_(name);
    return corrections[normalized] || normalized;
  }
  // An RSVP can be edited by the guest. Only names the hosts put on the
  // invitation may select a room. Duplicate names cannot select a room.
  Object.keys(invitations).forEach(function (owner) {
    invitations[owner].split(/\s+&\s+/).forEach(function (name) {
      var k = key(name);
      owners[k] = k in owners ? null : owner;
    });
  });
  rooms.forEach(function (room) {
    room.forEach(function (n) { var k = key(n); counts[k] = (counts[k] || 0) + 1; });
  });
  var confirmed = guests.map(key);
  var result = [];
  rooms.forEach(function (room) {
    var allowed = room.some(function (n) {
      var k = key(n);
      return k && owners[k] === String(row) && counts[k] === 1 && confirmed.indexOf(k) !== -1;
    });
    if (!allowed) return;
    var mine = [], others = [];
    room.forEach(function (n) {
      if (confirmed.indexOf(key(n)) !== -1) mine.push(n);
      else others.push(n);
    });
    result.push({ guests: mine, roommates: others });
  });
  return result;
}

/* ═══════════════ HELPERS ═══════════════ */

function sheet_(name) {
  var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!s) throw new Error('Missing sheet: ' + name + ' — run setup() first.');
  return s;
}

/**
 * Runs fn holding the same lock the web app takes, so setup() and the repair
 * functions never clear a tab while a guest's answer is being written to it.
 * A guest who submits meanwhile waits, or is asked to try again.
 */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally {
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}

/**
 * Reads a tab into the given header order, finding each column by its NAME,
 * and carries along every column it does not recognise.
 *
 * Returns { rows, extraHeaders }: each row is the values for `headers` (blank
 * where that column did not exist) followed by the unrecognised columns.
 * Callers clear the tab and write it back, so a column that matched nothing
 * and was dropped would be ERASED — keeping it is what makes setup() safe on
 * a sheet someone has added a column to.
 *
 * Matching ignores case and spacing: an exact header wins; failing that, a
 * header that starts with the name ("Holy Matrimony?") or that the name starts
 * with ("First opened" for "First opened (WIB)"). `aliases` maps a header to
 * older spellings.
 */
function readTable_(sheet, headers, aliases) {
  var out = { rows: [], extraHeaders: [] };
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 1) return out;
  var width = sheet.getLastColumn();
  var raw   = sheet.getRange(1, 1, 1, width).getValues()[0];
  var head  = raw.map(keyOf_);
  var body  = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues() : [];

  var names = headers.map(function (h) {
    return [h].concat((aliases && aliases[h]) || []).map(keyOf_);
  });
  var at = headers.map(function () { return -1; });
  var claimed = {};
  var claim = function (k, test) {
    for (var i = 0; i < width && at[k] < 0; i++) {
      if (!claimed[i] && head[i] && test(head[i])) { at[k] = i; claimed[i] = true; }
    }
  };
  names.forEach(function (list, k) {
    claim(k, function (h) { return list.indexOf(h) >= 0; });
  });
  names.forEach(function (list, k) {
    if (at[k] >= 0) return;
    claim(k, function (h) {
      return list.some(function (n) {
        return n.length >= 4 && h.length >= 4 && (h.indexOf(n) === 0 || n.indexOf(h) === 0);
      });
    });
  });

  var extra = [];
  for (var i = 0; i < width; i++) {
    if (claimed[i]) continue;
    var used = String(raw[i]).trim() !== '' || body.some(function (r) { return hasData_(r[i]); });
    if (used) extra.push(i);
  }
  out.extraHeaders = extra.map(function (i) { return raw[i]; });
  out.rows = body.map(function (r) {
    return at.map(function (i) { return i >= 0 ? r[i] : ''; })
             .concat(extra.map(function (i) { return r[i]; }));
  });
  return out;
}

/** A cell that holds something (an unticked checkbox does not count). */
function hasData_(v) {
  return v !== '' && v !== null && v !== undefined && v !== false;
}

/** Grow a tab so rows × cols fit. */
function ensureSize_(s, rows, cols) {
  if (s.getMaxRows() < rows) s.insertRowsAfter(s.getMaxRows(), rows - s.getMaxRows());
  if (s.getMaxColumns() < cols) s.insertColumnsAfter(s.getMaxColumns(), cols - s.getMaxColumns());
}

/* ─── Invitation identity: every name a row answers to ─── */

/**
 * The Invitation tab plus an index of every name each of its rows answers to:
 * its current "Name & Companion" and everything in its Link names cell.
 * `create` adds the Link names column when it is missing — only setup() and
 * refreshLinks() pass it; a guest's request never changes the sheet's shape.
 */
function invitationContext_(create, s) {
  s = s || SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INV_SHEET);
  var inv = { s: s, col: 0, cur: Object.create(null), alias: Object.create(null), lists: {},
              ids: Object.create(null), rowIds: {}, names: {}, seats: {}, holy: {}, ritzDefault: {}, current: [],
              ambiguous: Object.create(null) };
  if (!s) return inv;
  var head = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0];
  inv.col = linkNamesCol_(s, create, head);
  var idCol = head.indexOf(INV_ID_HEADER) + 1;
  var ritzCol = head.indexOf(RITZ_DEFAULT_HEADER) + 1;
  var n = s.getLastRow() - 1;
  if (n < 1) return inv;
  var width = Math.max(ICOL.HOLMAT, inv.col, idCol, ritzCol);
  var rows = s.getRange(2, 1, n, width).getValues();

  for (var i = 0; i < n; i++) {
    /* A row with no Guest name is skipped: a cleared row must not keep
       collecting answers through its old names. */
    var cur = currentName_(rows[i][ICOL.NAME - 1], rows[i][ICOL.COMPANION - 1]);
    if (!cur) continue;
    var row = i + 2, k = keyOf_(cur);
    if (k in inv.cur && inv.cur[k] !== row) inv.ambiguous[k] = true;
    else inv.cur[k] = row;
    inv.current.push({ name: k, row: row });
    inv.names[row] = cur;
    inv.seats[row] = Math.max(1, Math.min(20, parseInt(rows[i][ICOL.SEATS - 1], 10) || 2));
    inv.holy[row] = rows[i][ICOL.HOLMAT - 1] === true;
    var id = idCol ? String(rows[i][idCol - 1] || '') : '';
    inv.rowIds[row] = id;
    inv.ritzDefault[row] = ritzCol > 0 && rows[i][ritzCol - 1] === true;
    if (id) inv.ids[id] = id in inv.ids ? 0 : row; // duplicated IDs must not claim another guest
    inv.lists[row] = inv.col ? splitNames_(rows[i][inv.col - 1]) : [];
    inv.lists[row].forEach(function (a) {
      var ak = keyOf_(a);
      if (ak) inv.alias[ak] = ak in inv.alias && inv.alias[ak] !== row ? 0 : row;
    });
  }
  return inv;
}

/**
 * The Invitation row this name belongs to, or 0. A row's CURRENT name wins
 * over any row's older name. Duplicate current names or aliases are refused.
 */
function rowOf_(inv, name) {
  var k = keyOf_(name);
  if (!k || !inv) return 0;
  if (k in inv.cur) return inv.ambiguous[k] ? 0 : inv.cur[k];
  if (k in inv.alias) return inv.alias[k];
  return 0;
}
function answerRow_(inv, name, id) {
  return id ? inv.ids[String(id)] || 0 : rowOf_(inv, name);
}
function ambiguousName_(inv, name) {
  var k = keyOf_(name);
  return !!inv.ambiguous[k] || (!(k in inv.cur) && k in inv.alias && !inv.alias[k]);
}

/** A missing/ambiguous identity is refused rather than saved as an orphan.
 * Old name links remain valid; a sufficiently long, unique truncated name
 * is attached immediately instead of waiting for refreshLinks(). */
function resolveInvitation_(inv, p) {
  var raw = normKey_(p.key || p.name), row = 0, error = 'invitation_not_found';
  if (p.id) row = inv.ids[String(p.id)] || 0;
  else if (ambiguousName_(inv, raw)) error = 'invitation_ambiguous';
  else {
    row = rowOf_(inv, raw);
    if (!row) {
      var matches = rowsStartingWith_(inv, raw);
      if (matches.length === 1) row = matches[0];
      else if (matches.length > 1) error = 'invitation_ambiguous';
    }
  }
  if (!row) return { row: 0, error: error, key: raw, id: '' };
  return { row: row, error: '', key: !raw || raw === String(p.id) ? normKey_(inv.names[row]) : raw,
           name: clean_(inv.names[row], 120), id: inv.rowIds[row] || '' };
}

/**
 * Column of Link names, found by its header. With `create`, adds it after the
 * last used column when it is missing.
 */
function linkNamesCol_(s, create, head) {
  if (!head) head = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0];
  for (var i = 0; i < head.length; i++) {
    if (String(head[i]).trim() === LINKNAMES_HEADER) return i + 1;
  }
  if (!create) return 0;
  var col = Math.max(head.length, IHEADERS.length) + 1;
  ensureSize_(s, 1, col);
  s.getRange(1, col).setValue(LINKNAMES_HEADER)
   .setFontWeight('bold').setBackground('#292929').setFontColor('#ffffff');
  s.setColumnWidth(col, 260);
  return col;
}

/** Adds a name to one row's Link names (and to the index) unless it is there. */
function rememberName_(inv, row, name) {
  try {
    if (!inv || !inv.col || !row) return;
    var list = inv.lists[row] || [];
    var clean = clean_(name, 120).replace(/\s+/g, ' ');
    if (!clean || hasName_(list, clean)) return;
    var owner = rowOf_(inv, clean);
    if (owner && owner !== row) return;
    list = list.concat([clean]);
    inv.lists[row] = list;
    var k = keyOf_(clean);
    inv.alias[k] = k in inv.alias && inv.alias[k] !== row ? 0 : row;
    inv.s.getRange(row, inv.col).setValue(list.join('\n'));
  } catch (err) { /* bookkeeping only — never fail a guest's request over it */ }
}

/** "Name & Companion" as the link formula builds it, or '' for an empty row. */
function currentName_(name, comp) {
  name = String(name == null ? '' : name).trim();
  comp = String(comp == null ? '' : comp).trim();
  if (!name) return '';
  return comp ? name + ' & ' + comp : name;
}

function splitNames_(v) {
  return String(v == null ? '' : v).split(/\r?\n/)
    .map(function (x) { return x.trim(); }).filter(String);
}

function hasName_(list, name) {
  var k = keyOf_(name);
  for (var i = 0; i < list.length; i++) if (keyOf_(list[i]) === k) return true;
  return false;
}

function timeOf_(v) {
  var t = (v instanceof Date ? v : new Date(v)).getTime();
  return isNaN(t) ? 0 : t;
}

/**
 * Simple trigger — runs by itself whenever someone edits the sheet by hand.
 * When a Guest name or Companion cell on the Invitation tab changes, the name
 * the row had JUST BEFORE is kept in Link names: a link may already have gone
 * out under it. Covers the gap between two refreshLinks() runs, e.g. a name
 * corrected, that link sent, then corrected again.
 *
 * Deliberately narrow and silent: one-cell edits only (a paste over many cells
 * carries no old values), only a row that had a name, and any error is
 * swallowed — it must never get in the way of someone typing. (Every row to
 * 1000 already holds the link formula, so "had a name" is the only test.)
 */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    var r = e.range;
    if (r.getNumRows() !== 1 || r.getNumColumns() !== 1) return;
    var row = r.getRow(), col = r.getColumn();
    if (row < 2 || (col !== ICOL.NAME && col !== ICOL.COMPANION)) return;
    var s = r.getSheet();
    if (s.getName() !== INV_SHEET) return;
    var lc = linkNamesCol_(s, false);
    if (!lc) return;

    var old = e.oldValue === undefined ? '' : e.oldValue;    // undefined = cell was empty
    var now = s.getRange(row, ICOL.NAME, 1, 2).getValues()[0];
    var before = col === ICOL.NAME ? currentName_(old, now[1]) : currentName_(now[0], old);
    if (!before) return;

    var list = splitNames_(s.getRange(row, lc).getValue());
    if (hasName_(list, before)) return;
    list.push(before);
    s.getRange(row, lc).setValue(list.join('\n'));
  } catch (err) { /* never block an edit */ }
}

/** A save is acknowledged only after the invitation mirror also succeeds. */
function writeMirror_(invRow, rsvpRow) {
  sheet_(INV_SHEET).getRange(invRow, ICOL.STATUS, 1, 4).setValues([mirrorOf_(rsvpRow)]);
}

// Match against one snapshot, omitting the save IDs and history after column P.
function rsvpRows_(sheet) {
  var n = sheet.getLastRow() - 1;
  return n > 0 ? sheet.getRange(2, 1, n, COL.INV_ID).getValues() : [];
}

/**
 * The RSVP row for this key: its own row if it has one. Failing that, and only
 * when `inv` is given, a row that answered for the SAME invitation under
 * another of its names — so a guest re-sent a link after a rename finds their
 * answer and edits it, instead of adding a second response that the Dashboard
 * would count twice. If several did, the most recent.
 */
function findRsvpRow_(rows, key, inv, id) {
  var n = rows.length;
  var want = keyOf_(key);
  var mine = inv ? resolveInvitation_(inv, { key: key, id: id }).row : 0;
  var best = 0, bestT = -1;
  for (var j = 0; j < n; j++) {
    var theirs = rows[j][COL.KEY - 1];
    var storedId = rows[j][COL.INV_ID - 1];
    if (id && storedId && storedId !== id) continue;
    var owner = inv ? resolveInvitation_(inv, { key: theirs, id: storedId }).row : 0;
    if (!(id && storedId === id) && !(mine && owner === mine) &&
        !(!inv && want && keyOf_(theirs) === want)) continue;
    var t = timeOf_(rows[j][COL.TIME - 1]);
    if (t >= bestT) { best = j + 2; bestT = t; }
  }
  return best;
}

/** Pre-July "Opens" tab (key | first | last | count), folded into Invitation. */
function foldOpensTab_(ss, s) {
  var old = ss.getSheetByName(OPENS_SHEET);
  if (!old) return;
  if (old.getLastRow() > 1) {
    SpreadsheetApp.flush();
    var inv = invitationContext_(false, s);
    old.getRange(2, 1, old.getLastRow() - 1, 4).getValues().forEach(function (r) {
      var row = rowOf_(inv, r[0]);
      if (!row) return;
      s.getRange(row, ICOL.FIRST, 1, 3)
       .setValues([[stamp_(r[1]), stamp_(r[2]), parseInt(r[3], 10) || '']]);
    });
  }
  ss.deleteSheet(old);
}

/**
 * The stored form of a key: whitespace collapsed, cut at 80 characters.
 * Existing RSVP rows were written with exactly this, so it must not change —
 * compare through keyOf_, which cuts both sides the same way.
 */
function normKey_(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** The comparison form of a key. */
function keyOf_(s) {
  return normKey_(s).toLowerCase();
}

/** Format a Date as an Indonesian-time (WIB, UTC+7) stamp: "17 Jul 2026, 15:04". */
function wib_(d) {
  return Utilities.formatDate(d, TZ, 'd MMM yyyy, HH:mm');
}

/** Open-tracking cell → WIB string. Dates get formatted; "--" placeholders vanish. */
function stamp_(v) {
  if (!v) return '';
  if (v instanceof Date) return wib_(v);
  var s = String(v).trim();
  return /^[-—–\s]*$/.test(s) ? '' : s;
}

function clean_(s, max) {
  return String(s == null ? '' : s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, max);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
