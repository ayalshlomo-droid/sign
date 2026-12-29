/* Customer page: read, initial every page, sign, submit. */
(function () {
  'use strict';
  const S = window.SignCore, $ = S.$, esc = S.esc;
  const app = $('#app');
  const token = decodeURIComponent((location.hash || '').slice(1)).replace(/[^A-Za-z0-9-]/g, '');
  const preview = /[?&]preview\b/.test(location.search);
  const CENTRAL = 'America/Chicago';

  let rec, pdfBytes, pdfDoc, pages, fields;
  const st = { initials: [], savedInitials: null, sig: null, name: '', consent: false };

  const fmt = (ms) => ms ? new Date(ms).toLocaleString('en-US', { timeZone: CENTRAL, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' (Central)' : '-';
  const toast = (msg) => {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  };
  const stateBox = (icon, title, text, extra) => {
    app.innerHTML = '<div class="state"><div class="big">' + icon + '</div><h2 class="mont">' + title + '</h2>' + text + (extra || '') + '</div>';
    const bar = $('.bar'); if (bar) bar.remove();
  };

  window.addEventListener('hashchange', () => location.reload());

  async function start() {
    if (!token) { location.replace('https://www.atticsafe.com'); return; }
    let res;
    try { res = await S.api({ action: 'view', t: token, peek: preview }); }
    catch (e) { stateBox('📶', 'No connection', '<p>We couldn\'t load your agreement. Check your internet and try again.</p>', '<p><button class="btn btn-green" onclick="location.reload()">Try again</button></p>'); return; }
    if (!res.ok) {
      if (res.error === 'expired') return showExpired(res);
      stateBox('🔒', 'This link is not active', '<p>This signing link was turned off or does not exist. Please contact Attic Safe at <a href="tel:+15127669089">(512) 766-9089</a>.</p>');
      return;
    }
    if (res.status === 'signed') return showSigned(res);
    rec = res;
    pdfBytes = S.b64ToBytes(rec.pdf);
    delete rec.pdf;
    fields = rec.fields;
    st.name = rec.customer;
    await build();
  }

  // The price was good until a date and that date passed (the agreement wasn't signed in time).
  function showExpired(res) {
    const d = res.expiresAt ? new Date(res.expiresAt).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }) : '';
    stateBox('⏰', 'This offer has expired', '<p class="lead">' + (d ? 'The price in this agreement was good until <b>' + esc(d) + '</b>.' : 'This agreement wasn’t signed in time.') + '</p>' +
      '<p>We’d be happy to send you a new one. Please call Attic Safe at <a href="tel:+15127669089">(512) 766-9089</a>.</p>');
  }
  // Deadlines shown at the top of the agreement: sign by (price) and dates held until.
  function deadlineHtml(r) {
    if (!r.expiresAt && !r.holdUntil) return '';
    const tz = { timeZone: 'America/Chicago' };
    const day = (t) => new Date(t).toLocaleDateString('en-US', Object.assign({ weekday: 'long', month: 'long', day: 'numeric' }, tz));
    const when = (t) => new Date(t).toLocaleString('en-US', Object.assign({ weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }, tz));
    const holdOn = r.holdUntil && Date.now() < r.holdUntil;
    return '<div class="deadline">' +
      (r.expiresAt ? '<p><b>Sign by ' + esc(day(r.expiresAt)) + '</b> to lock in this price.</p>' : '') +
      (r.holdUntil ? (holdOn ? '<p>Your dates are held until <b>' + esc(when(r.holdUntil)) + '</b>. After that we may need to offer them to another customer and find you new dates.</p>'
        : '<p>The hold on your dates has ended. If they’ve been given to another customer, we’ll find you new dates.</p>') : '') +
      '</div>';
  }

  function showSigned(res) {
    const bytes = S.b64ToBytes(res.pdf);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    showDone({ title: res.title, customer: res.customer, url: url,
      note: 'Signed by <b>' + esc(res.signedName || res.customer) + '</b> on ' + esc(fmt(res.signedAt)) + '.' });
  }

  // The confirmation page: "Thank you! Your … has been successfully submitted." and, when something is due, Pay Now.
  function showDone(o) {
    const title = o.title || 'Agreement';
    window.scrollTo(0, 0);
    stateBox('✅', 'Thank you!', '<p class="lead">Your <b>' + esc(title) + '</b> has been successfully submitted.</p>',
      (preview ? '' : '<div class="paybox wait" id="paybox"><div class="spinner sm"></div><span>Getting your payment link…</span></div>') +
      (o.note ? '<p class="small-note">' + o.note + '</p>' : '') +
      '<p style="margin-top:18px"><a class="btn btn-ghost" href="' + o.url + '" download="' + esc(o.customer + ' - ' + title + ' (signed).pdf') + '">Download your copy</a></p>' +
      '<p style="margin-top:14px"><a href="https://www.atticsafe.com">atticsafe.com</a></p>');
    if (!preview) loadPay();
  }

  async function loadPay() {
    const box = $('#paybox'); if (!box) return;
    const C = window.SIGN_CONFIG || {};
    if (!C.CRM_API_URL) { box.remove(); return; }
    let r = null;
    for (let i = 0; i < 2 && !r; i++) {
      try {
        const body = { action: 'payForSign', sid: token };
        if (C.PAY_BASE) body.payBase = C.PAY_BASE;
        const res = await fetch(C.CRM_API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' });
        r = await res.json();
      } catch (e) { r = null; }
    }
    if (!document.body.contains(box)) return;
    box.classList.remove('wait');
    if (!r || !r.ok) {
      box.innerHTML = '<p>We couldn\'t load the payment link.</p><button type="button" class="btn btn-ghost" id="payretry">Try again</button>';
      $('#payretry').onclick = () => { box.className = 'paybox wait'; box.innerHTML = '<div class="spinner sm"></div><span>Getting your payment link…</span>'; loadPay(); };
      return;
    }
    if (!(r.due > 0)) {
      if (r.paid) { box.classList.add('ok'); box.innerHTML = '✓ ' + (r.kind === 'balance' ? 'Paid in full' : 'Your deposit is paid') + '. Thank you!'; }
      else box.remove();
      return;
    }
    const usd = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
    const main = r.card || r.page;
    box.innerHTML = '<div class="pb-what">' + esc(r.what) + '</div><div class="pb-amt">' + esc(usd(r.due)) + '</div>' +
      '<a class="btn btn-pay btn-block" id="paynow" href="' + esc(main) + '">Pay Now</a>' +
      (r.card ? '<a class="pb-alt" id="payalt" href="' + esc(r.page) + '">Zelle or check — no card fee</a>' : '<div class="pb-sub">Card, Zelle or check</div>') +
      (r.test ? '<div class="pb-test">Test mode — no real money is charged</div>' : '');
  }

  async function build() {
    const read = await S.readPdf(pdfBytes);
    pages = read.pages;
    pdfDoc = read.doc;
    const sig = fields.customer.sig;
    app.innerHTML =
      '<section class="hero"><p class="kicker">' + esc(rec.title || 'Service Agreement') + '</p><h1>' + esc(rec.customer) + '</h1>' +
      (rec.address ? '<p>' + esc(rec.address) + '</p>' : '') +
      '<div class="steps"><span>1. Read</span><span>2. Initial each page</span><span>3. Sign</span></div></section>' +
      '<div class="wrap">' + deadlineHtml(rec) + '<p class="summary" style="margin:2px 2px 14px">Please read the agreement. Tap the green boxes to initial each page, then sign on the last page.</p>' +
      '<div id="pages"></div>' +
      '<section class="finish" id="finish"><h2>Finish &amp; submit</h2>' +
      '<p class="summary" id="fsum"></p>' +
      '<label class="check"><input type="checkbox" id="consent"><span>I agree to sign this agreement electronically. My initials and signature here are the same as signing on paper.</span></label>' +
      '<button class="btn btn-green btn-block" id="submit" disabled>Submit signed agreement</button>' +
      '<p class="summary" style="margin-top:12px;text-align:center">' + (rec.email ? 'A copy will be emailed to ' + esc(rec.email) + '.' : 'You can download a copy after you submit.') + '</p></section>' +
      '<footer>Attic Safe · 2511 Stenson Dr, Cedar Park, TX · <a href="tel:+15127669089">(512) 766-9089</a></footer></div>';
    document.body.insertAdjacentHTML('beforeend', '<div class="bar"><div class="bar-in"><div class="prog"><b id="pt"></b><span id="ps"></span><div class="meter"><i id="pm"></i></div></div><button class="btn btn-green" id="next">Start</button></div></div>');

    const box = $('#pages');
    const width = box.clientWidth;
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      const sec = document.createElement('section');
      sec.className = 'pg'; sec.id = 'pg' + i;
      sec.innerHTML = '<div class="pg-label"><span>Page ' + (i + 1) + ' of ' + pages.length + '</span><span class="pst" id="pst' + i + '"></span></div><div class="pg-inner"><canvas></canvas></div>';
      box.appendChild(sec);
      const inner = $('.pg-inner', sec);
      const ib = fields.initials[i];
      if (ib) {
        inner.insertAdjacentHTML('beforeend', '<button type="button" class="spot ini need" id="ini' + i + '" style="' + S.boxCss(ib, pg) + '" aria-label="Initial page ' + (i + 1) + '"></button>' +
          '<button type="button" class="tag" id="tini' + i + '" style="left:calc(' + (ib.x / pg.w * 100) + '% - 6px);top:' + ((pg.h - ib.y - ib.h / 2) / pg.h * 100) + '%">Initial</button>');
        $('#ini' + i).onclick = () => tapInitial(i);
        $('#tini' + i).onclick = () => tapInitial(i);
      }
      if (sig.page === i) {
        inner.insertAdjacentHTML('beforeend', '<button type="button" class="spot sig need" id="sig" style="' + S.boxCss(sig, pg) + '" aria-label="Sign here"></button>' +
          '<button type="button" class="tag" id="tsig" style="left:calc(' + (sig.x / pg.w * 100) + '% - 6px);top:' + ((pg.h - sig.y - sig.h / 2) / pg.h * 100) + '%">Sign here</button>');
        ['name', 'date'].forEach((k) => {
          const f = fields.customer[k];
          if (f) inner.insertAdjacentHTML('beforeend', '<div class="ptext" data-size="' + (f.size || 11) + '" data-pw="' + pg.w + '" id="pt' + k + '" style="left:' + (f.x / pg.w * 100) + '%;top:' + ((pg.h - f.y) / pg.h * 100) + '%"></div>');
        });
        $('#sig').onclick = tapSign; $('#tsig').onclick = tapSign;
      }
      await S.renderPage(pdfDoc, i + 1, $('canvas', sec), width);
    }
    sizeText();
    window.addEventListener('resize', sizeText);
    $('#consent').onchange = (e) => { st.consent = e.target.checked; refresh(); };
    $('#submit').onclick = submit;
    $('#next').onclick = next;
    refresh();
  }

  function sizeText() {
    document.querySelectorAll('.ptext').forEach((el) => {
      const w = el.parentElement.clientWidth;
      el.style.fontSize = (Number(el.dataset.size) * w / Number(el.dataset.pw)) + 'px';
    });
  }

  function tasks() {
    const out = [];
    fields.initials.forEach((b, i) => { if (b) out.push({ kind: 'ini', page: i, done: !!st.initials[i] }); });
    out.push({ kind: 'sig', page: fields.customer.sig.page, done: !!st.sig });
    return out;
  }

  function refresh() {
    const t = tasks(), done = t.filter((x) => x.done).length, all = done === t.length;
    const nxt = t.find((x) => !x.done);
    $('#pt').textContent = all ? 'All done ✓' : done + ' of ' + t.length + ' done';
    $('#ps').textContent = all ? (st.consent ? 'Ready to submit' : 'Check the box and submit') : (nxt.kind === 'ini' ? 'Initial page ' + (nxt.page + 1) : 'Sign on page ' + (nxt.page + 1));
    $('#pm').style.width = (done / t.length * 100) + '%';
    const nb = $('#next');
    nb.textContent = all ? (st.consent ? 'Submit' : 'Finish') : done === 0 ? 'Start' : 'Next';
    fields.initials.forEach((b, i) => {
      if (!b) return;
      const s = $('#ini' + i), tg = $('#tini' + i), d = !!st.initials[i];
      s.classList.toggle('done', d); s.classList.toggle('need', !d); tg.classList.toggle('hide', d);
      s.innerHTML = d ? '<img alt="" src="' + st.initials[i].url + '">' : '';
      $('#pst' + i).innerHTML = d ? '<span class="ok">✓ Initialed</span>' : '';
    });
    const s = $('#sig'), d = !!st.sig;
    s.classList.toggle('done', d); s.classList.toggle('need', !d); $('#tsig').classList.toggle('hide', d);
    s.innerHTML = d ? '<img alt="" src="' + st.sig.url + '">' : '';
    if ($('#ptname')) $('#ptname').textContent = d ? st.name : '';
    if ($('#ptdate')) $('#ptdate').textContent = d ? S.todayText() : '';
    if (d) { const p = fields.customer.sig.page; $('#pst' + p).innerHTML = '<span class="ok">✓ ' + (st.initials[p] ? 'Initialed & signed' : 'Signed') + '</span>'; }
    $('#fsum').innerHTML = 'Initialed <b>' + st.initials.filter(Boolean).length + ' of ' + fields.initials.filter(Boolean).length + '</b> pages · Signature <b>' + (d ? '✓ ' + esc(st.name) : 'not yet') + '</b> · Date <b>' + S.todayText() + '</b>';
    $('#submit').disabled = !(all && st.consent);
  }

  function scrollToEl(el) {
    const r = el.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + r.top - window.innerHeight / 2 + r.height / 2, behavior: 'smooth' });
  }

  function next() {
    const t = tasks(), nxt = t.find((x) => !x.done);
    if (!nxt) {
      if (st.consent) return submit();
      scrollToEl($('#finish'));
      return;
    }
    const el = nxt.kind === 'ini' ? $('#ini' + nxt.page) : $('#sig');
    scrollToEl(el);
    setTimeout(() => (nxt.kind === 'ini' ? tapInitial(nxt.page) : tapSign()), 450);
  }

  async function tapInitial(i) {
    if (!st.initials[i] && st.savedInitials) {
      st.initials[i] = st.savedInitials;
      refresh();
      toast('Page ' + (i + 1) + ' initialed');
      return;
    }
    const r = await S.openPad({ title: st.initials[i] ? 'Redraw your initials' : 'Draw your initials', kind: 'initials', hint: 'Your initials (e.g. ' + initialsOf(rec.customer) + ')', ok: 'Initial page ' + (i + 1) });
    if (!r || !r.png) return;
    st.savedInitials = r.png;
    st.initials[i] = r.png;
    refresh();
    if (st.initials.filter(Boolean).length === 1) toast('Tip: tap the next pages to reuse your initials');
  }

  async function tapSign() {
    const r = await S.openPad({ title: 'Sign with your finger', kind: 'sig', askName: true, name: st.name, hint: 'Sign here', ok: 'Done' });
    if (!r || !r.png) return;
    st.sig = r.png; st.name = r.name || st.name;
    refresh();
    const t = tasks().find((x) => !x.done);
    if (!t) setTimeout(() => scrollToEl($('#finish')), 250);
  }

  function initialsOf(name) {
    return String(name || '').split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase()).slice(0, 3).join('') || 'JF';
  }

  async function submit() {
    if ($('#submit').disabled) return;
    const busy = document.createElement('div');
    busy.className = 'busy'; busy.innerHTML = '<div class="spinner"></div><div>Signing your agreement…</div>';
    document.body.appendChild(busy);
    try {
      const now = new Date();
      let logo = null;
      try { logo = new Uint8Array(await (await fetch('brand/logo.png')).arrayBuffer()); } catch (e) { /* no logo */ }
      const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
      const date = S.todayText(now);
      const n = fields.initials.filter(Boolean).length;
      const rows = [
        ['Document', (rec.title || 'Agreement') + ' (' + pages.length + ' pages + this record page)'],
        ['Company', 'Attic Safe, 2511 Stenson Dr, Cedar Park, TX 78613 · (512) 766-9089'],
        ['Customer', rec.customer],
        ['Customer email', rec.email || '-'],
        ['Property address', rec.address || '-'],
        ['Sent for signature', fmt(rec.createdAt)],
        ['Link first opened', fmt(rec.openedAt || Date.now())],
        ['Signed', now.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }) + (tz ? ' (' + tz + ')' : '')],
        ['Name typed by signer', st.name],
        ['Pages initialed', n === pages.length ? 'All ' + n + ' pages' : n + ' pages'],
        ['Consent', 'Signer checked: "I agree to sign this agreement electronically. My initials and signature here are the same as signing on paper."'],
        ['Device', navigator.userAgent],
        ['Document fingerprint', 'SHA-256 of the agreement as sent: ' + rec.hash, true],
      ];
      const out = await S.stamp(pdfBytes, [{
        fields: fields.customer, initialsBoxes: fields.initials.filter(Boolean), initials: st.initials,
        sig: st.sig, name: st.name, date: date,
      }], { rows: rows, logo: logo, footer: 'Signed electronically at sign.atticsafe.com · Record ID: ' + rec.id });
      const res = await S.api({ action: 'submit', t: token, pdf: S.bytesToB64(out), name: st.name, consent: true, device: navigator.userAgent, clientTime: now.toString(), hash: rec.hash }, 120000);
      busy.remove();
      if (!res.ok) {
        if (res.error === 'already_signed') { location.reload(); return; }
        if (res.error === 'changed') { alert('Attic Safe just updated this agreement. The page will reload so you can review and sign the latest version.'); location.reload(); return; }
        if (res.error === 'expired') { showExpired(res); return; }
        if (res.error === 'link_off') { stateBox('🔒', 'This link is not active', '<p>Please contact Attic Safe at <a href="tel:+15127669089">(512) 766-9089</a>.</p>'); return; }
        throw new Error(res.message || res.error);
      }
      const url = URL.createObjectURL(new Blob([out], { type: 'application/pdf' }));
      showDone({ title: rec.title, customer: rec.customer, url: url,
        note: res.emailedCustomer ? 'A copy was emailed to <b>' + esc(res.email) + '</b>.' : '' });
    } catch (e) {
      busy.remove();
      toast('Something went wrong. Please try again.');
      console.error(e);
    }
  }

  start().catch((e) => { console.error(e); stateBox('⚠️', 'Something went wrong', '<p>Please reload the page or call us at <a href="tel:+15127669089">(512) 766-9089</a>.</p>'); });
})();
