/**
 * SocialHub API v1
 * Standalone Apps Script backed by the "SocialHub Data" Google Sheet (SHEET_ID below).
 *
 * Setup (one time):
 *  1. Create a Google Sheet named "SocialHub Data" and put its id in SHEET_ID.
 *  2. Create a standalone Apps Script project (script.google.com), paste this file, save.
 *  3. Run the function `setup` once (approve the permissions prompt).
 *  4. Deploy > New deployment > Web app.
 *       Execute as: Me.   Who has access: Anyone.
 *  5. Copy the Web app URL into app/config.js (API_URL).
 *  6. Open the app and sign in. The FIRST person to sign in becomes the owner/admin.
 *
 * Data model is multi-tenant ready: every booking, shift and staff row carries an `org`.
 * Today there is one org ("ssc"). Later, other owners get their own org and log in.
 */

const SHEETS = {
  Orgs:     ['id','name','plan','active','created'],
  Staff:    ['id','org','name','phone','email','role','pinHash','active','created'],
  Bookings: ['id','org','date','start','end','title','location','address','type','public','status','notes','created','updated'],
  Shifts:   ['id','org','bookingId','role','start','end','pay','claimedBy','status','updated'],
  Sessions: ['token','staffId','expires'],
  Log:      ['ts','staffId','action','detail']
};
// roles:  admin (platform + SSC owner), owner (future: other businesses), crew
// shift status: open | requested | confirmed | pending_approval (future: owner-posted shifts)
const DEFAULT_ORG = 'ssc';
// The SocialHub Data spreadsheet. Standalone script, so it opens the sheet by id.
const SHEET_ID = '1_MNaEuXZW-IKnzJIkprOl0Azxsg3P-qfHZe6_9JnpVg';
function book() { return SpreadsheetApp.openById(SHEET_ID); }
const SESSION_DAYS = 60;

/* ---------------- setup ---------------- */
function setup() {
  const ss = book();
  ss.setSpreadsheetTimeZone('America/Los_Angeles');
  Object.keys(SHEETS).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const head = SHEETS[name];
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SALT')) props.setProperty('SALT', Utilities.getUuid());
  if (rows('Orgs').length === 0) append('Orgs', {id: DEFAULT_ORG, name: 'Sourdough Social Club', plan: 'founder', active: true, created: new Date()});
  const s1 = ss.getSheetByName('Sheet1'); if (s1 && ss.getSheets().length > 1) ss.deleteSheet(s1);
}

/* ---------------- http ---------------- */
function doGet(e)  { return handle(e.parameter || {}); }
function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) {}
  return handle(body);
}
function handle(p) {
  let out;
  try { out = {ok: true, data: route(p)}; }
  catch (err) { out = {ok: false, error: String(err.message || err)}; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function route(p) {
  switch (p.action) {
    case 'ping':           return {time: new Date().toISOString()};
    case 'publicBookings': return publicBookings(p.org || DEFAULT_ORG);
    case 'login':          return login(p.name, p.pin);
  }
  const me = auth(p.token);
  switch (p.action) {
    case 'me':            return publicStaff(me);
    case 'schedule':      return schedule(me);
    case 'claim':         return withLock(function () { return claim(me, p.shiftId); });
    case 'release':       return withLock(function () { return release(me, p.shiftId); });
    case 'logout':        return logout(p.token);
  }
  requireAdmin(me);
  switch (p.action) {
    case 'saveBooking':   return withLock(function () { return saveBooking(me, p.booking); });
    case 'deleteBooking': return withLock(function () { return deleteBooking(me, p.id); });
    case 'saveShift':     return withLock(function () { return saveShift(me, p.shift); });
    case 'deleteShift':   return withLock(function () { return deleteRow('Shifts', p.id, me.org); });
    case 'decide':        return withLock(function () { return decide(me, p.shiftId, p.approve); });
    case 'staff':         return rows('Staff').filter(function (s) { return s.org === me.org; }).map(publicStaff);
    case 'saveStaff':     return withLock(function () { return saveStaff(me, p.staff); });
  }
  throw new Error('Unknown action');
}

/* ---------------- auth ---------------- */
function hashPin(pin) {
  const salt = PropertiesService.getScriptProperties().getProperty('SALT');
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + String(pin));
  return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function login(name, pin) {
  name = String(name || '').trim(); pin = String(pin || '').trim();
  if (!name || !/^\d{4,8}$/.test(pin)) throw new Error('Enter your name and a 4–8 digit PIN.');
  return withLock(function () {
    const staff = rows('Staff');
    let me = staff.find(function (s) { return s.name.toLowerCase() === name.toLowerCase() && truthy(s.active); });
    if (!me && !staff.some(function (s) { return s.role === 'admin'; })) {
      me = {id: id(), org: DEFAULT_ORG, name: name, phone: '', email: '', role: 'admin', pinHash: hashPin(pin), active: true, created: new Date()};
      append('Staff', me);
      logIt(me.id, 'bootstrap-admin', name);
    }
    if (!me || me.pinHash !== hashPin(pin)) { Utilities.sleep(600); throw new Error('Name or PIN not recognized.'); }
    const token = Utilities.getUuid() + Utilities.getUuid();
    append('Sessions', {token: token, staffId: me.id, expires: new Date(Date.now() + SESSION_DAYS * 864e5)});
    return {token: token, me: publicStaff(me)};
  });
}
function auth(token) {
  if (!token) throw new Error('AUTH');
  const s = rows('Sessions').find(function (x) { return x.token === token; });
  if (!s || new Date(s.expires) < new Date()) throw new Error('AUTH');
  const me = rows('Staff').find(function (x) { return x.id === s.staffId && truthy(x.active); });
  if (!me) throw new Error('AUTH');
  return me;
}
function logout(token) { deleteWhere('Sessions', function (r) { return r.token === token; }); return true; }
function requireAdmin(me) { if (me.role !== 'admin' && me.role !== 'owner') throw new Error('Owner only.'); }
function publicStaff(s) { return {id: s.id, name: s.name, role: s.role, phone: s.phone, email: s.email, active: truthy(s.active)}; }

/* ---------------- reads ---------------- */
function publicBookings(org) {
  const today = ymd(new Date());
  return rows('Bookings')
    .filter(function (b) { return b.org === org && truthy(b.public) && b.status !== 'cancelled' && ymd(b.date) >= today; })
    .map(function (b) { return {date: ymd(b.date), start: hm(b.start), end: hm(b.end), title: b.title, location: b.location, address: b.address, type: b.type}; })
    .sort(byDate);
}
function schedule(me) {
  const from = ymd(new Date(Date.now() - 14 * 864e5));
  const bookings = rows('Bookings').filter(function (b) { return b.org === me.org && ymd(b.date) >= from; })
    .map(function (b) { return Object.assign({}, b, {date: ymd(b.date), start: hm(b.start), end: hm(b.end), public: truthy(b.public)}); }).sort(byDate);
  const ids = {}; bookings.forEach(function (b) { ids[b.id] = true; });
  const names = {}; rows('Staff').forEach(function (s) { names[s.id] = s.name; });
  const shifts = rows('Shifts').filter(function (s) { return s.org === me.org && ids[s.bookingId]; })
    .map(function (s) { return Object.assign({}, s, {start: hm(s.start), end: hm(s.end), claimedName: names[s.claimedBy] || ''}); });
  return {me: publicStaff(me), bookings: bookings, shifts: shifts};
}

/* ---------------- crew actions ---------------- */
function claim(me, shiftId) {
  const s = findRow('Shifts', shiftId, me.org);
  if (s.status !== 'open') throw new Error('That shift is already taken.');
  updateRow('Shifts', shiftId, {claimedBy: me.id, status: me.role === 'admin' ? 'confirmed' : 'requested', updated: new Date()});
  logIt(me.id, 'claim', shiftId); return true;
}
function release(me, shiftId) {
  const s = findRow('Shifts', shiftId, me.org);
  if (s.claimedBy !== me.id && me.role !== 'admin') throw new Error('Not your shift.');
  updateRow('Shifts', shiftId, {claimedBy: '', status: 'open', updated: new Date()});
  logIt(me.id, 'release', shiftId); return true;
}

/* ---------------- owner actions ---------------- */
function saveBooking(me, b) {
  if (!b || !b.date || !b.title) throw new Error('Date and title are required.');
  const rec = {org: me.org, date: txt(b.date), start: txt(b.start), end: txt(b.end), title: b.title, location: b.location || '', address: b.address || '',
               type: b.type || 'market', public: !!b.public, status: b.status || 'confirmed', notes: b.notes || '', updated: new Date()};
  if (b.id) { findRow('Bookings', b.id, me.org); updateRow('Bookings', b.id, rec); return b.id; }
  rec.id = id(); rec.created = new Date(); append('Bookings', rec); logIt(me.id, 'add-booking', rec.title); return rec.id;
}
function deleteBooking(me, bid) {
  findRow('Bookings', bid, me.org);
  deleteWhere('Shifts', function (s) { return s.bookingId === bid; });
  return deleteRow('Bookings', bid, me.org);
}
function saveShift(me, s) {
  if (!s || !s.bookingId) throw new Error('Shift needs a booking.');
  findRow('Bookings', s.bookingId, me.org);
  const rec = {org: me.org, bookingId: s.bookingId, role: s.role || 'Crew', start: txt(s.start), end: txt(s.end), pay: s.pay || '', updated: new Date()};
  if (s.id) { updateRow('Shifts', s.id, rec); return s.id; }
  rec.id = id(); rec.claimedBy = ''; rec.status = 'open'; append('Shifts', rec); return rec.id;
}
function decide(me, shiftId, approve) {
  const s = findRow('Shifts', shiftId, me.org);
  if (s.status !== 'requested') throw new Error('Nothing to approve.');
  updateRow('Shifts', shiftId, approve ? {status: 'confirmed', updated: new Date()} : {status: 'open', claimedBy: '', updated: new Date()});
  logIt(me.id, approve ? 'approve' : 'reject', shiftId); return true;
}
function saveStaff(me, st) {
  if (!st || !st.name) throw new Error('Name is required.');
  const role = st.role === 'admin' && me.role === 'admin' ? 'admin' : 'crew';
  const rec = {org: me.org, name: st.name.trim(), phone: st.phone || '', email: st.email || '', role: role, active: st.active !== false};
  if (st.pin) { if (!/^\d{4,8}$/.test(String(st.pin))) throw new Error('PIN must be 4–8 digits.'); rec.pinHash = hashPin(st.pin); }
  if (st.id) { findRow('Staff', st.id, me.org); updateRow('Staff', st.id, rec); return st.id; }
  if (!rec.pinHash) throw new Error('New crew need a starting PIN.');
  if (rows('Staff').some(function (x) { return x.name.toLowerCase() === rec.name.toLowerCase(); })) throw new Error('That name is already used.');
  rec.id = id(); rec.created = new Date(); append('Staff', rec); return rec.id;
}

/* ---------------- sheet helpers ---------------- */
function sheet(name) { return book().getSheetByName(name); }
function rows(name) {
  const sh = sheet(name); const v = sh.getDataRange().getValues(); const head = v.shift();
  return v.filter(function (r) { return r.join('') !== ''; }).map(function (r) { const o = {}; head.forEach(function (h, i) { o[h] = r[i]; }); return o; });
}
function append(name, obj) { sheet(name).appendRow(SHEETS[name].map(function (h) { return obj[h] === undefined ? '' : obj[h]; })); }
function rowIndex(name, key) {
  const v = sheet(name).getRange(2, 1, Math.max(sheet(name).getLastRow() - 1, 1), 1).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === String(key)) return i + 2;
  return -1;
}
function findRow(name, key, org) {
  const r = rows(name).find(function (x) { return String(x.id) === String(key); });
  if (!r || (org && r.org !== org)) throw new Error('Not found.');
  return r;
}
function updateRow(name, key, patch) {
  const i = rowIndex(name, key); if (i < 0) throw new Error('Not found.');
  const head = SHEETS[name]; const sh = sheet(name);
  const cur = sh.getRange(i, 1, 1, head.length).getValues()[0];
  sh.getRange(i, 1, 1, head.length).setValues([head.map(function (h, j) { return patch[h] === undefined ? cur[j] : patch[h]; })]);
}
function deleteRow(name, key, org) { findRow(name, key, org); sheet(name).deleteRow(rowIndex(name, key)); return true; }
function deleteWhere(name, fn) {
  const sh = sheet(name); const all = rows(name);
  for (let i = all.length - 1; i >= 0; i--) if (fn(all[i])) sh.deleteRow(i + 2);
}
function withLock(fn) { const l = LockService.getScriptLock(); l.waitLock(20000); try { return fn(); } finally { l.releaseLock(); } }
function logIt(staffId, action, detail) { append('Log', {ts: new Date(), staffId: staffId, action: action, detail: detail}); }
// Store dates/times as plain text so Sheets doesn't convert them (1899 time values drift by minutes).
function txt(v) { return v ? "'" + String(v) : ''; }
function id() { return Utilities.getUuid().slice(0, 8); }
function truthy(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
function ymd(d) { if (!d) return ''; if (typeof d === 'string') return d.slice(0, 10); return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function hm(t) { if (!t) return ''; if (typeof t === 'string') return t.slice(0, 5); return Utilities.formatDate(t, Session.getScriptTimeZone(), 'HH:mm'); }
function byDate(a, b) { return (a.date + a.start).localeCompare(b.date + b.start); }
