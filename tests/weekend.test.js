const assert = require('node:assert/strict');
const {Sheet, createBackendFixture} = require('./helpers/rsvp-fixture');

const {context, sheets, get, post} = createBackendFixture([
  ['Ms. Alex Example', '', 'sample-id-1'],
  ['Sam Example', 'Lee Sample', 'sample-id-2'],
  ['Jamie Example', '', 'sample-id-3']
]);
const a = 'sample-id-1', b = 'sample-id-2', c = 'sample-id-3';
sheets.Invitation.rows[1][4] = true;
const status = id => get({action:'status', id});
const weekend = (id, extra) => get({action:'status', weekend:'1', id, ...extra});
const config = {spreadsheetId:'hotel-fixture',tab:'Rooming',sourceYear:2026,aliases:[]};
const hotel = new Sheet(['Hotel']);
hotel.appendRow(['','No','Name #1','Name #2','Extra Bed','Check In ','Check Out','Notes']);
const day = (d, year = 2027) => new Date(Date.UTC(year, 0, d));
hotel.appendRow(['',1,'Alex Example','Pat Example','Robin Example',day(8),day(10),'Private']);
hotel.appendRow(['',2,'Sam Example','Lee Sample','',day(7,2026),day(12,2026)]);
hotel.appendRow(['',3,'Alex Example','Early Arrival','',day(6),day(8)]);
hotel.appendRow(['',4,'Alex Example','Later Stay','',day(10),day(11)]);
hotel.appendRow(['',5,'Jamie Example','','',day(8),day(10)]);
hotel.appendRow(['',6,'Alex Example','Prior Year','',day(8,2025),day(10,2025)]);
let reads = 0;
context.PropertiesService = {getScriptProperties:()=>({
  getProperty: key => key === 'WEEKEND_ROOMS' ? JSON.stringify(config) : null
})};
context.SpreadsheetApp.openById = id => {
  reads++;
  return {getSheetByName: tab => id === 'hotel-fixture' && tab === 'Rooming' ? hotel : null,
    getSpreadsheetTimeZone: ()=>'Asia/Bangkok'};
};
context.Utilities.formatDate = (d, tz, format) => format === 'yyyyMMdd'
  ? d.toISOString().slice(0,10).replaceAll('-','') : '12 Oct 2026, 03:00';

function confirm(id, guests, stay = 'provided', dinner = ['yes']) {
  const answer = {id, attending:'yes', pax:guests.length, guests:JSON.stringify(guests),
    diets:JSON.stringify(guests.map(()=>'none')), welcomeDinner:JSON.stringify(dinner)};
  assert.equal(post({...answer, action:'rsvp'}).ok,true);
  assert.equal(post({...answer, action:'details', accommodation:stay, nights:2}).ok,true);
}

assert.equal(weekend(a).found,false);
assert.equal(post({action:'rsvp',id:a,attending:'yes',pax:1}).ok,true);
assert.equal(weekend(a).found,false);
confirm(a,['Alex Example']);
confirm(b,['Sam Example','Lee Sample'],'custom',['yes','no']);
confirm(c,['Jamie Example'],'provided',['no']);
const key = 'Ms. Alex Example';
assert.equal(get({action:'status',key}).invite.id,'');
assert.equal(weekend('',{key}).rooms,undefined);
assert.equal(weekend('invalid',{key}).found,false);
assert.equal(status(a).rooms,undefined);
assert.equal(reads,0);

const before = JSON.stringify([sheets,hotel]);
// Reading the weekend guide must not fetch the invitation header or matched RSVP twice.
const lookups = {invitation:0, rsvp:0, rooms:0};
for (const [name, sheet] of Object.entries({invitation:sheets.Invitation, rsvp:sheets.RSVP, rooms:hotel})) {
  const getRange = sheet.getRange.bind(sheet);
  sheet.getRange = (...args) => { lookups[name]++; return getRange(...args); };
}
const formatDate = context.Utilities.formatDate;
const formatted = [];
context.Utilities.formatDate = (date, tz, format) => {
  if (format === 'yyyyMMdd') formatted.push(date.getTime());
  return formatDate(date, tz, format);
};
const personal = weekend(a,{key:'Sam Example & Lee Sample',hm:'0'});
assert.deepEqual(lookups, {invitation:2, rsvp:1, rooms:1});
assert.equal(formatted.length, new Set(formatted).size, 'format each distinct hotel date once per request');
context.Utilities.formatDate = formatDate;
assert.equal(personal.invite.name,key);
assert.equal(personal.invite.holyMatrimony,true);
assert.deepEqual(personal.rooms,[{guests:['Alex Example'],roommates:['Pat Example','Robin Example']}]);
assert.doesNotMatch(JSON.stringify(personal),/Sam Example|Earlier|Early Arrival|Later Stay|Prior Year|Private|sample-id|diets|wishes|requestId/);
const pair = weekend(b,{hm:'1'});
assert.equal(pair.invite.holyMatrimony,false);
assert.deepEqual(pair.rooms,[{guests:['Sam Example','Lee Sample'],roommates:[]}]);
assert.deepEqual(pair.dinnerGuests,['Sam Example']);
assert.equal(weekend(c).dinner,false);
assert.deepEqual(weekend(c).rooms,[{guests:['Jamie Example'],roommates:[]}]);
assert.equal(JSON.stringify([sheets,hotel]),before);

// A spelling correction is host-controlled, never inferred from a near match.
hotel.rows[2][2] = 'Alec Example';
assert.deepEqual(weekend(a).rooms,[]);
config.aliases = [['Alex Example','Alec Example']];
assert.equal(weekend(a).rooms.length,1);
hotel.appendRow(['',7,'Alec Example','Other Guest','',day(9),day(11)]);
assert.deepEqual(weekend(a).rooms,[]);
hotel.rows.pop();
sheets.Invitation.rows[3][1] = 'Alec Example';
assert.deepEqual(weekend(a).rooms,[]);
sheets.Invitation.rows[3][1] = 'Jamie Example';
hotel.rows[1][2] = 'Wrong column';
assert.deepEqual(weekend(a).rooms,[]);
hotel.rows[1][2] = 'NAME #1';
confirm(a,['Sam Example']);
assert.deepEqual(weekend(a).rooms,[],'an edited RSVP never grants access to another room');
confirm(a,['Alex Example'],'self');
assert.equal(weekend(a).rooms,undefined);
confirm(a,['Alex Example'],'provided');
context.SpreadsheetApp.openById = () => {throw Error('private file inaccessible');};
assert.deepEqual(weekend(a).rooms,[]);
assert.equal(weekend(a).found,true);
assert.equal(post({id:a,action:'rsvp',attending:'no'}).ok,true);
assert.equal(weekend(a).found,false);
// Refreshing older invitation sheets must also work without a guide column.
{
  const fixture = createBackendFixture();
  const sheet = fixture.sheets.Invitation;
  const refresh = () => fixture.context.writeInvitationFormulas_(sheet);
  const message = row => sheet.rows[row - 1][sheet.rows[0].indexOf('WhatsApp message')];
  refresh();
  assert.ok(!message(2).includes('Your Wedding Weekend details'));
  sheet.rows[0][20] = 'Wedding Weekend';
  refresh();
  for (const row of [2, 3]) {
    const value = message(row);
    assert.ok(value.includes('Sunset Cruise by Meridian 2'));
    assert.ok(value.includes('3:30–4:15 PM — Registration at ICONSIAM Pier 1'));
    assert.ok(value.includes('4:30 PM — Boarding at ICONSIAM Pier 2'));
    assert.ok(value.includes('View on Maps → https://www.google.com/maps/search/?api=1&query=ICONSIAM+Pier+1+Bangkok'));
    assert.ok(value.includes('View on Maps → https://www.google.com/maps/search/?api=1&query=ICONSIAM+Pier+2+Bangkok'));
    assert.ok(value.includes('Dress Code — *All White*'));
    assert.ok(value.includes('4:30 PM — Cocktail Party'));
    assert.ok(value.includes('IF(E' + row + '=TRUE,"3:00 PM — Holy Matrimony"'));
    assert.ok(value.includes('IF(U' + row + '="","","*Your Wedding Weekend details*"&CHAR(10)&U' + row + '&'));
    assert.ok(value.includes('&F' + row + '&'));
  }
}
// Count visible guide visits per invitation, independently of the original opens log.
{
  const id = 'sample-id-1';
  const {sheets, get, post, cache, lock} = createBackendFixture([['Sample First','Sample Second',id]]);
  const log = sheets['Weekend opens'] = new Sheet([
    'Opened at (WIB)', 'Invitation no.', 'Invitation name', 'Invitation key', 'Visit ID'
  ]);
  const lookup = () => get({action:'status', id, weekend:'1'});
  const answer = {id, attending:'yes', pax:2, guests:JSON.stringify(['Sample First','Sample Second']),
    diets:'["none","none"]', welcomeDinner:'["yes","yes"]'};
  assert.equal(lookup().visit, undefined);
  assert.equal(post({...answer,action:'rsvp'}).ok, true);
  assert.equal(lookup().visit, undefined);
  assert.equal(post({...answer,action:'details',accommodation:'self'}).ok, true);
  assert.equal(get({action:'status',id}).visit, undefined);
  const otherData = () => JSON.stringify([sheets.Invitation,sheets.RSVP,sheets['Opens log'],sheets['Guest List']]);
  const before = otherData();
  const first = lookup().visit;
  const second = lookup().visit;
  assert.ok(first && second && first !== second);
  const open = requestId => post({action:'weekendOpen',requestId});
  assert.equal(open('unissued_visit').tracked, false);
  assert.equal(log.rows.length, 1);
  lock.available = false;
  assert.equal(open(first).error, 'busy');
  assert.equal(lock.waits.at(-1), 1);
  lock.available = true;
  assert.equal(open(first).tracked, true);
  assert.equal(open(first).duplicate, true);
  cache.delete('save:' + first);
  assert.equal(open(first).duplicate, true);
  assert.equal(log.rows.length, 2);
  assert.ok(Number.isFinite(log.rows[1][0].getTime()));
  assert.deepEqual(Array.from(log.rows[1].slice(1)),[1,'Sample First & Sample Second','inv:'+id,first]);
  assert.equal(post({action:'weekendOpen',requestId:second,id:'someone-else',name:'Other'}).tracked,true);
  assert.equal(log.rows[2][3],'inv:'+id);
  assert.equal(log.rows.length, 3);
  const expired = lookup().visit;
  cache.delete('guide:' + expired);
  assert.equal(open(expired).tracked, false);
  assert.equal(log.rows.length, 3);
  delete sheets['Weekend opens'];
  const accessible = lookup();
  assert.equal(accessible.found,true);
  assert.equal(open(accessible.visit).error,'setup_required');
  assert.equal(otherData(),before);
}
console.log('Personal guide, visit history, invitation identity, party assignments and private room filtering: OK');
