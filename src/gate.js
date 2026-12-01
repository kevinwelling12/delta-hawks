// Sign-in gate for the web build. The page ships with no athlete data: after Google sign-in, the
// signed-in email must be on the members list (Firestore members/{email}); the security rules then let
// the browser read the portal data (portals/{xc|track}, gzipped JSON in chunks). The data is cached in
// IndexedDB by version, so a normal visit costs two small reads. Then the portal's own script runs
// exactly as in the claude.ai build.
(function () {
  window.DH_GATE_RUNNING = true;
  const KEY = window.DH_PORTAL, $ = s => document.querySelector(s);
  const gate = $('#dh-gate'), box = $('#dh-gate .dh-box');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const show = html => { box.innerHTML = html; gate.hidden = false; };

  if (!window.firebase || !window.FIREBASE_CONFIG) {
    show('<h2>Not set up yet</h2><p>This site has no Firebase project configured. See docs/setup.md.</p>');
    return;
  }
  firebase.initializeApp(window.FIREBASE_CONFIG);
  const auth = firebase.auth(), db = firebase.firestore();
  // Connection type: Firestore's default auto-detects long polling where needed (forcing it throws alongside that default).
  if (window.DH_EMULATOR) { auth.useEmulator('http://127.0.0.1:9099'); db.useEmulator('127.0.0.1', 8080); }
  let me = null, started = false, running = null, stage = 'starting';
  // Watchdog: if the portal has not started after 20 s, say where it is stuck instead of leaving a blank or spinning page.
  setTimeout(() => {
    if (started || !gate.hidden && !/Loading|Checking/.test(box.textContent)) return;
    show(`<h2>Taking longer than usual</h2><p>The portal hasn't opened yet. This is usually a weak connection.</p>
      <p><button class="chip dh-go" data-dh="retry">Try again</button> <button class="chip" data-dh="signout">Sign out</button></p>
      <p class="sub" style="margin-top:18px">Details for Kevin: stuck at "${esc(stage)}" (${esc(navigator.userAgent)})</p>`);
  }, 20000);

  // ---- IndexedDB cache: one record per portal, {version, text}
  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open('delta-hawks', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('portals');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const cacheGet = k => Promise.race([cacheGet0(k), new Promise(res => setTimeout(() => res(null), 4000))]);   // Safari's storage can fail to answer: skip it
  const cacheGet0 = async k => { try { const d = await idb(); return await new Promise(res => { const q = d.transaction('portals').objectStore('portals').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) { return null; } };
  const cachePut = async (k, v) => { try { const d = await idb(); d.transaction('portals', 'readwrite').objectStore('portals').put(v, k); } catch (e) {} };
  const cacheDel = async k => { try { const d = await idb(); await new Promise(res => { const t = d.transaction('portals', 'readwrite'); t.objectStore('portals').delete(k); t.oncomplete = t.onerror = t.onabort = res; }); } catch (e) {} };
  const cacheClear = async () => { try { const d = await idb(); await new Promise(res => { const t = d.transaction('portals', 'readwrite'); t.objectStore('portals').clear(); t.oncomplete = t.onerror = t.onabort = res; }); } catch (e) {} };

  // who was let in on this device last time (for opening from the saved copy while the check runs)
  const memo = { get: () => { try { return JSON.parse(localStorage.getItem('dh-member') || 'null'); } catch (e) { return null; } },
                 set: v => { try { localStorage.setItem('dh-member', JSON.stringify(v)); } catch (e) {} },
                 clear: () => { try { localStorage.removeItem('dh-member'); } catch (e) {} } };
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('The connection timed out.'), { code: 'timeout' })), ms))]);

  async function gunzip(bytes) {
    if (!window.DecompressionStream) throw new Error('This browser is too old to open the portal. Please update it.');
    const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(s).text();
  }
  async function loadData(retry = 1) {
    const cached = await cacheGet(KEY);
    let meta;
    try { meta = await db.doc('portals/' + KEY).get(); }
    catch (e) { if (cached && cached.gz) return { ...cached, text: await gunzip(cached.gz) }; throw e; }   // offline: use the last copy on this device
    if (!meta.exists) throw new Error('No results have been published yet.');
    const m = meta.data();
    if (cached && cached.version === m.version && cached.gz) return { ...cached, text: await gunzip(cached.gz) };
    const parts = await Promise.all(Array.from({ length: m.chunks }, (_, i) =>
      db.doc(`portals/${KEY}/chunks/${String(i).padStart(3, '0')}`).get()));
    const arrs = parts.map(p => p.exists ? p.data().data.toUint8Array() : new Uint8Array()), all = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
    let o = 0; arrs.forEach(a => { all.set(a, o); o += a.length; });
    // A publish overwrites the chunks in place, so a download during one can mix old and new chunks: read the version again and retry
    let text;
    try { text = await gunzip(all); } catch (e) { if (retry > 0) { await new Promise(r => setTimeout(r, 2000)); return loadData(retry - 1); } throw e; }
    const rec = { version: m.version, updated: m.updated, gz: all };   // saved compressed (about 1 MB); Safari handles that far better than a 10 MB string
    cachePut(KEY, rec);                                                  // only a copy that opened is saved
    return { ...rec, text };
  }
  function runApp(text) {
    $('#data').textContent = text;
    document.querySelectorAll('script[type="text/x-dh-app"]').forEach(s => {
      const n = document.createElement('script'); n.textContent = s.textContent; document.body.appendChild(n);
    });
  }

  // ---- account line in the footer, members panel for admins
  function accountLine() {
    const foot = $('footer.foot'); if (!foot || $('#dh-acct')) return;
    const p = document.createElement('p'); p.id = 'dh-acct'; p.style.margin = '6px 0 0';
    p.innerHTML = `Signed in as ${esc(me.email)}${me.role === 'admin' ? ' · <a href="#" data-dh="members">Members</a>' : ''} · <a href="#" data-dh="signout">Sign out</a>${window.DH_BUILD ? `<br><span style="font-size:12px;color:var(--muted)">Version ${esc(window.DH_BUILD)}</span>` : ''}`;
    foot.appendChild(p);
  }
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-dh]'); if (!a) return; e.preventDefault();
    const act = a.dataset.dh;
    if (act === 'signin') { lastErr = null; signIn(); }
    else if (act === 'retry') location.reload();
    else if (act === 'signout') { cacheClear(); memo.clear(); auth.signOut().then(() => location.reload()); }
    else if (act === 'members') openMembers();
    else if (act === 'close') $('#dh-members').hidden = true;
    else if (act === 'remove') removeMember(a.dataset.email);
  });

  async function openMembers() {
    const panel = $('#dh-members'); panel.hidden = false;
    const body = panel.querySelector('.dh-list'); body.innerHTML = '<p class="sub">Loading…</p>';
    try {
      const snap = await db.collection('members').get();
      const rows = snap.docs.map(d => ({ email: d.id, ...d.data() })).sort((a, b) => a.role.localeCompare(b.role) || a.email.localeCompare(b.email));
      body.innerHTML = `<ul class="list">${rows.map(r => `<li><span class="ln">${esc(r.name || r.email)}</span><span class="lm">${esc(r.email)} · ${esc(r.role)}</span>
        <span class="lt">${r.email === me.email ? '<small>You</small>' : `<button class="chip" data-dh="remove" data-email="${esc(r.email)}">Remove</button>`}</span></li>`).join('')}</ul>`;
    } catch (e) { body.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
  }
  async function removeMember(email) {
    if (!confirm(`Remove ${email}? They will lose access right away.`)) return;
    try { await db.doc('members/' + email).delete(); openMembers(); } catch (e) { alert(e.message); }
  }
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'dh-add') return; e.preventDefault();
    const f = e.target, email = f.email.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { alert('Enter an email address.'); return; }
    try {
      await db.doc('members/' + email).set({ role: f.role.value, name: f.name.value.trim(), added: new Date().toISOString().slice(0, 10), by: me.email });
      f.reset(); openMembers();
    } catch (e2) { alert(e2.message); }
  });

  // Links opened inside another app (Gmail, Facebook, Instagram, the Google app...) use a built-in browser
  // that Google blocks for sign-in and that loses the sign-in state; ask for Safari or Chrome instead.
  const inApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|GSA\/|LinkedInApp|Snapchat|Twitter|MicroMessenger|; wv\)/.test(navigator.userAgent);
  const openHint = '<p class="sub">If you opened this link inside another app (Gmail, Messages preview, Facebook, the Google app), use its menu to <b>Open in Safari</b> (or Chrome), then sign in there.</p>';
  async function signIn() {
    const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    try { await auth.signInWithPopup(p); }
    catch (e) {
      const c = e.code || '';
      if (c === 'auth/popup-blocked' || c === 'auth/operation-not-supported-in-this-environment') return auth.signInWithRedirect(p);
      if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request' || c === 'auth/user-cancelled') return;   // they closed the Google window: stay on the sign-in card
      failed(e);
    }
  }
  let lastErr = null;
  function failed(e) {
    lastErr = e;
    show(`<h2>Sign-in didn't finish</h2><p>Please tap the button to try again.</p>
      <p><button class="chip dh-go" data-dh="signin">Sign in with Google</button></p>${openHint}
      <p class="sub" style="margin-top:18px">Details: ${esc(e.message || e)}</p>`);
  }
  const signInCard = () => show(`<h2>Delta Hawks results</h2><p>This portal is for invited members of the club. Sign in with the Google account your invite was sent to.</p>
    ${inApp ? '<p class="note">This page is open inside another app, where Google sign-in does not work. Use the app\'s menu to <b>Open in Safari</b> (or Chrome), then sign in there.</p>' : ''}
    <p><button class="chip dh-go" data-dh="signin">Sign in with Google</button></p>`);

  auth.getRedirectResult().catch(failed);
  // Runs the portal. Inline scripts run as they are appended, so any error in the portal's own script is caught here.
  const start = (rec, role, email) => {
    const errs = [], h = e => errs.push(e.message || String(e));
    window.addEventListener('error', h);
    window.DH_ROLE = role; window.DH_EMAIL = email; window.DH_DB = db;   // read by admin-only extras (src/course_prs.js, src/entries.js)
    try { runApp(rec.text); } finally { window.removeEventListener('error', h); }
    if (errs.length) throw Object.assign(new Error(errs[0]), { code: 'app' });
    me = { email, role }; started = window.DH_STARTED = true; accountLine(); gate.hidden = true;
    try { sessionStorage.removeItem('dh-retry'); } catch (e) {}
  };
  // The portal failed to start: drop this device's copy and reload once with a fresh download, then show the error.
  const broken = async e => {
    await cacheDel(KEY);
    let again = false; try { again = sessionStorage.getItem('dh-retry') === '1'; sessionStorage.setItem('dh-retry', '1'); } catch (x) {}
    if (!again) { location.reload(); return; }
    show(`<h2>Couldn't open the results</h2><p>Something went wrong starting the portal on this device.</p>
      <p><button class="chip dh-go" data-dh="retry">Try again</button> <button class="chip" data-dh="signout">Sign out</button></p>
      <p class="sub" style="margin-top:18px">Details for Kevin: ${esc(e.message || e)} (${esc(navigator.userAgent)})</p>`);
  };
  const stalled = e => show(`<h2>Couldn't load the results</h2><p>${esc(e.message || e)} This is usually a weak connection.</p>
    <p><button class="chip dh-go" data-dh="retry">Try again</button> <button class="chip" data-dh="signout">Sign out</button></p>
    <p class="sub" style="margin-top:18px">Details for Kevin: ${esc(e.code || 'no code')} at "${esc(stage)}" (${esc(navigator.userAgent)})</p>`);
  const notInvited = email => { cacheClear(); memo.clear();          // removed members keep nothing on the device
    show(`<h2>Not on the list yet</h2><p>${esc(email)} hasn't been invited. Ask Kevin to add this address, or sign in with a different Google account.</p>
      <p><button class="chip" data-dh="signout">Use a different account</button></p>`); };
  const checkMember = async email => { const d = await timeout(db.doc('members/' + email).get(), 12000); return d.exists ? d.data() : null; };
  // Right after the Google sign-in, Firestore's first read can go out before it has the new token and come back
  // "Missing or insufficient permissions" (a reload then works). Refresh the token and try again, twice at most.
  const freshAuth = async (f, tries = 2) => {
    for (let i = 0; ; i++) {
      try { return await f(); }
      catch (e) {
        if (i >= tries || !/permission-denied|unauthenticated/.test(e.code || '')) throw e;
        try { await timeout(auth.currentUser.getIdToken(true), 8000); } catch (x) {}
        await new Promise(r => setTimeout(r, 500 * (i + 1)));
      }
    }
  };

  stage = 'restoring sign-in';
  auth.onAuthStateChanged(async user => {
    if (!user) { lastErr ? failed(lastErr) : signInCard(); return; }
    if (started || running === user.uid) return;                   // one run per sign-in, even if this fires twice
    running = user.uid;
    stage = 'reading saved copy';
    const email = (user.email || '').toLowerCase(), known = memo.get(), cached = await cacheGet(KEY);

    // Seen here before: open the saved copy now, then check membership and newer results in the background.
    if (known && known.email === email && cached && cached.gz) {
      stage = 'opening saved copy';
      try { start({ text: await timeout(gunzip(cached.gz), 15000) }, known.role, email); } catch (e) { broken(e); return; }
      try {
        const m = await checkMember(email);
        if (!m) { await cacheClear(); memo.clear(); location.reload(); return; }   // removed: reload shows "Not on the list"
        memo.set({ email, role: m.role });
        const meta = await timeout(db.doc('portals/' + KEY).get(), 12000);
        if (meta.exists && meta.data().version !== cached.version) { await loadData(); newResults(); }
      } catch (e) {}                                              // offline or slow: keep showing the saved copy
      return;
    }

    stage = 'checking invite';
    show('<h2>Delta Hawks results</h2><p class="sub">Checking your invite…</p>');
    let m;
    try { m = await freshAuth(() => checkMember(email)); } catch (e) { running = null; stalled(e); return; }
    if (!m) { notInvited(email); return; }
    memo.set({ email, role: m.role });
    stage = 'downloading results';
    show('<h2>Delta Hawks results</h2><p class="sub">Loading results…</p>');
    let rec;
    try { rec = await timeout(freshAuth(loadData), 45000); } catch (e) { running = null; stalled(e); return; }
    stage = 'starting portal';
    try { start(rec, m.role, email); } catch (e) { broken(e); }
  });
  function newResults() {                                         // newer results were saved in the background
    const main = $('main.wrap'); if (!main || $('#dh-new')) return;
    const n = document.createElement('p'); n.id = 'dh-new'; n.className = 'note'; n.style.marginTop = '0';
    n.innerHTML = 'New results are available. <a href="#" data-dh="retry">Reload to see them</a>.';
    main.prepend(n);
  }

  // ---- Pull to refresh, for the home screen web app (it has no reload button; Safari tabs have their own).
  // Pull down at the top of the page; on release, download newer results if there are any, then reload.
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (standalone) {
    const ind = document.createElement('div'); ind.id = 'dh-ptr'; ind.innerHTML = '<i>↓</i><span>Pull to refresh</span>';
    document.body.appendChild(ind);
    const label = t => { ind.querySelector('span').textContent = t; };
    const PULL = 70;                                           // finger travel (px) needed to refresh
    let y0 = null, x0 = 0, dist = 0, busy = false, axis = null, frame = 0, ready = false;
    const reset = () => { ind.classList.add('on'); ind.classList.remove('ready'); ind.style.opacity = 0; ind.style.transform = 'translate(-50%,-70px)'; ready = false; };
    const blocked = () => !started || busy || !$('#dh-members').hidden || window.scrollY > 0;
    const draw = () => {                                        // once per screen refresh, so the pill tracks the finger smoothly
      frame = 0;
      ind.style.opacity = Math.min(dist / PULL, 1);
      ind.style.transform = `translate(-50%,${Math.min(dist * 0.6, PULL + 20) - 70}px)`;
      if ((dist >= PULL) !== ready) { ready = dist >= PULL; ind.classList.toggle('ready', ready); label(ready ? 'Release to refresh' : 'Pull to refresh'); }
    };
    document.addEventListener('touchstart', e => {
      if (blocked() || e.touches.length !== 1) { y0 = null; return; }
      y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; dist = 0; axis = null; ind.classList.remove('on');
    }, { passive: true });
    document.addEventListener('touchmove', e => {
      if (y0 === null) return;
      const dy = e.touches[0].clientY - y0, dx = e.touches[0].clientX - x0;
      if (!axis) {                                              // decide once, after a little movement: a downward pull, or anything else
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        axis = dy > 0 && dy > Math.abs(dx) ? 'pull' : 'other';
        if (axis === 'other') { y0 = null; return; }
      }
      if (window.scrollY > 0) { y0 = null; dist = 0; reset(); return; }   // the page scrolled instead
      dist = Math.max(dy, 0);
      if (!frame) frame = requestAnimationFrame(draw);
    }, { passive: true });
    document.addEventListener('touchend', async () => {
      if (y0 === null) return; y0 = null;
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      if (dist < PULL) { reset(); dist = 0; return; }
      dist = 0; busy = true; ind.classList.add('on', 'busy'); ind.classList.remove('ready'); ind.style.opacity = 1; ind.style.transform = 'translate(-50%,0)';
      label('Checking for new results');
      try {
        const cached = await cacheGet(KEY), meta = await timeout(db.doc('portals/' + KEY).get(), 10000);
        if (meta.exists && (!cached || meta.data().version !== cached.version)) { label('Downloading new results'); await timeout(loadData(), 45000); }
      } catch (e) {}                                            // offline or slow: reload anyway, the saved copy still opens
      location.reload();
    });
  }
})();
