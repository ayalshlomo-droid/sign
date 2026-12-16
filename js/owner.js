/* Owner page: upload an agreement, check the spots, sign your side, get the customer link. */
(function () {
  'use strict';
  const S = window.SignCore, $ = S.$, esc = S.esc;
  const app = $('#app');
  const LS = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  let pin = LS.get('sign_pin'), owner = LS.get('sign_owner');
  let job = null; // the agreement being prepared
  let tab = 'new';

  const toast = (msg) => { const t = document.createElement('div'); t.className = 'toast'; t.style.bottom = '24px'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); };
  const busy = (text) => { const b = document.createElement('div'); b.className = 'busy'; b.innerHTML = '<div class="spinner"></div><div>' + esc(text) + '</div>'; document.body.appendChild(b); return () => b.remove(); };
  const fmt = (ms) => ms ? new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

  /* ---------- login ---------- */
  function showLogin(err) {
    $('#whobar').textContent = '';
    app.innerHTML = '<div class="card" style="max-width:380px;margin:30px auto"><h2 style="justify-content:center">Send an agreement</h2>' +
      '<p class="note" style="text-align:center;margin:0 0 16px">Enter your Attic Safe PIN</p>' +
      (err ? '<div class="warn">' + esc(err) + '</div>' : '') +
      '<label class="fld"><input class="pin" id="pin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="8"></label>' +
      '<button class="btn btn-green btn-block" id="go">Log in</button></div>';
    const go = async () => {
      const p = $('#pin').value.trim();
      if (!p) return;
      const done = busy('Checking…');
      try {
        const r = await S.api({ action: 'login', pin: p });
        done();
        if (!r.ok) return showLogin(r.error === 'bad_pin' ? 'Wrong PIN. Try again.' : 'Could not log in (' + r.error + ').');
        pin = p; owner = r.name; LS.set('sign_pin', p); LS.set('sign_owner', r.name);
        main();
      } catch (e) { done(); showLogin('No connection. Try again.'); }
    };
    $('#go').onclick = go;
    $('#pin').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    setTimeout(() => $('#pin').focus(), 50);
  }

  function logout() { LS.del('sign_pin'); LS.del('sign_owner'); pin = null; owner = null; showLogin(); }

  /* ---------- main ---------- */
  function main() {
    $('#whobar').innerHTML = esc(owner) + ' · <a href="#" id="lo">Log out</a>';
    $('#lo').onclick = (e) => { e.preventDefault(); logout(); };
    app.innerHTML = '<div class="tabs"><button id="tnew">New agreement</button><button id="tsent">Sent</button></div><div id="view"></div>';
    $('#tnew').onclick = () => { tab = 'new'; render(); };
    $('#tsent').onclick = () => { tab = 'sent'; render(); };
    render();
  }
  function render() {
    $('#tnew').classList.toggle('on', tab === 'new');
    $('#tsent').classList.toggle('on', tab === 'sent');
    if (tab === 'new') (job && job.created ? showCreated() : job ? showPrepare() : showPick());
    else showSent();
  }

  function showPick(err) {
    $('#view').innerHTML = '<div class="card"><h2><span class="n">1</span>Choose the agreement</h2>' + (err ? '<div class="warn">' + esc(err) + '</div>' : '') +
      '<label class="pick"><input type="file" id="file" accept="application/pdf,.pdf"><span style="font-size:30px">📄</span>Tap to choose the PDF<small>The service agreement with the scope of work</small></label></div>';
    $('#file').onchange = (e) => { const f = e.target.files[0]; if (f) loadFile(f); };
  }

  async function loadFile(file) {
    if (file.size > 14 * 1024 * 1024) return showPick('That PDF is too large (max 14 MB).');
    const done = busy('Reading the agreement…');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const read = await S.readPdf(bytes);
      const f = S.detect(read.pages);
      const info = S.readInfo(read.pages);
      job = { bytes: bytes, doc: read.doc, pages: read.pages, fields: f, info: info, fileName: file.name, contractorSign: !!f.contractor };
      done();
      showPrepare();
    } catch (e) {
      done(); console.error(e);
      showPick('Could not read that file. Is it a PDF?');
    }
  }

  async function showPrepare() {
    const f = job.fields, info = job.info;
    const savedName = LS.get('sign_cname_' + owner) || '';
    const savedSig = LS.get('sign_csig_' + owner);
    job.csig = job.csig || (savedSig ? JSON.parse(savedSig) : null);
    job.cname = job.cname || savedName;
    $('#view').innerHTML =
      '<div class="card"><h2><span class="n">1</span>' + esc(job.fileName) + '</h2><p class="note" style="margin:0">' + job.pages.length + ' pages · <a href="#" id="other">choose another file</a></p></div>' +
      brokenTextWarning() +
      '<div class="card"><h2><span class="n">2</span>Customer</h2>' +
      '<label class="fld">Customer name<input id="cname" value="' + esc(info.customer) + '" autocomplete="off"></label>' +
      '<div class="grid2"><label class="fld">Email (for his copy)<input id="cemail" type="email" value="' + esc(info.email) + '" autocomplete="off"></label>' +
      '<label class="fld">Mobile phone<input id="cphone" type="tel" value="' + esc(info.phone) + '" autocomplete="off"></label></div>' +
      '<label class="fld">Property address<input id="caddr" value="' + esc(info.address) + '" autocomplete="off"></label></div>' +
      '<div class="card" id="spots"><h2><span class="n">3</span>Where the customer signs</h2>' +
      (f.customer ? '' : '<div class="warn">I couldn\'t find "Customer Signature" in this PDF. Tap <b>Choose signature spot</b>, then tap the page where the customer should sign.</div>') +
      '<p class="note" style="margin:0 0 10px">Green = customer initials on every page and signs at the end. Navy = you.</p>' +
      '<div class="thumbs" id="thumbs"></div>' +
      '<p style="margin:12px 0 0"><button class="btn btn-ghost" id="move">' + (f.customer ? 'Move signature spot' : 'Choose signature spot') + '</button></p></div>' +
      (f.contractor ? '<div class="card"><h2><span class="n">4</span>Your signature (contractor)</h2>' +
        '<label class="check" style="margin:0 0 12px"><input type="checkbox" id="csign"' + (job.contractorSign ? ' checked' : '') + '><span>Sign my side now (contractor name, signature and today\'s date)</span></label>' +
        '<div id="cbox"><label class="fld">Your name as it should appear<input id="cown" value="' + esc(job.cname) + '" placeholder="e.g. Ayal Shlomo"></label>' +
        '<div class="sigprev" id="csigbtn">' + (job.csig ? '<img src="' + job.csig.url + '" alt=""><span>Tap to sign again</span>' : '<span>✍ Tap to sign with your finger</span>') + '</div></div></div>' : '') +
      '<button class="btn btn-green btn-block" id="create">Create signing link</button>' +
      '<p class="note" style="text-align:center">The customer gets a link to initial, sign and submit on his phone. The signed PDF is emailed to you.</p>';

    $('#other').onclick = (e) => { e.preventDefault(); job = null; showPick(); };
    if (f.contractor) {
      const cb = () => { job.contractorSign = $('#csign').checked; $('#cbox').style.display = job.contractorSign ? '' : 'none'; };
      $('#csign').onchange = cb; cb();
      $('#cown').oninput = (e) => { job.cname = e.target.value; };
      $('#csigbtn').onclick = async () => {
        const r = await S.openPad({ title: 'Your signature', kind: 'sig', hint: 'Sign here', ok: 'Save' });
        if (!r || !r.png) return;
        job.csig = r.png; LS.set('sign_csig_' + owner, JSON.stringify(r.png));
        $('#csigbtn').innerHTML = '<img src="' + r.png.url + '" alt=""><span>Tap to sign again</span>';
      };
    }
    $('#move').onclick = () => {
      job.moving = !job.moving;
      $('#spots').classList.toggle('moving', job.moving);
      $('#move').textContent = job.moving ? 'Now tap the page where he signs…' : 'Move signature spot';
      if (job.moving) toast('Tap the spot on the page where the customer should sign');
    };
    $('#create').onclick = create;
    await drawThumbs();
  }

  /* An emoji (🐭 ✅ …) in the program that made the PDF turns into junk like "Ø=Ü", and some phones
     then show that whole line with big gaps between the letters and the end cut off. */
  function brokenTextWarning() {
    const bad = [];
    job.pages.forEach((pg, i) => {
      const rows = {};
      pg.items.forEach((t) => { const k = Math.round(t.y); (rows[k] = rows[k] || []).push(t); });
      Object.keys(rows).forEach((k) => {
        const line = rows[k].sort((a, b) => a.x - b.x).map((t) => t.str).join(' ');
        if (/Ø[<=>?]|þÿ|[\u0000-\u0008\uFFFD]/.test(line)) bad.push({ page: i + 1, line: line });
      });
    });
    if (!bad.length) return '';
    return '<div class="card" style="border:2px solid #f0b429"><h2>⚠ Check the PDF first</h2>' +
      '<p class="note" style="margin:0 0 8px;color:#6b4e00">This PDF has a character that didn’t print correctly, usually an <b>emoji</b> (like 🐭 ✅ 👍) in the text. ' +
      'On some phones that line shows big gaps between the letters and the end is cut off:</p>' +
      bad.slice(0, 3).map((b) => '<div class="linkbox" style="font-weight:400;font-size:14px;margin:6px 0">Page ' + b.page + ': ' + esc(b.line.length > 140 ? '…' + b.line.slice(-140) : b.line) + '</div>').join('') +
      '<p class="note" style="margin:8px 0 0">Best: remove the emoji in the program that made the PDF and upload the new PDF. You can still send this one.</p></div>';
  }

  async function drawThumbs() {
    const box = $('#thumbs');
    box.innerHTML = '';
    const f = job.fields;
    for (let i = 0; i < job.pages.length; i++) {
      const pg = job.pages[i];
      const d = document.createElement('div');
      d.className = 'thumb';
      d.innerHTML = '<div class="pg-label"><span>Page ' + (i + 1) + '</span></div><div class="pg-inner"><canvas></canvas></div>';
      box.appendChild(d);
      const inner = $('.pg-inner', d);
      const mk = (b, cls, label) => { if (b && b.page === i) inner.insertAdjacentHTML('beforeend', '<div class="mk ' + cls + '" style="' + S.boxCss(b, pg) + '">' + (label ? '<span>' + label + '</span>' : '') + '</div>'); };
      mk(f.initials[i], '', 'Initials');
      if (f.customer) { mk(f.customer.sig, '', 'Customer signs'); mk(f.customer.name && Object.assign({}, f.customer.name, { y: f.customer.name.y - 2 }), 't', ''); mk(f.customer.date && Object.assign({}, f.customer.date, { y: f.customer.date.y - 2 }), 't', ''); }
      if (f.contractor) mk(f.contractor.sig, 'c', 'You');
      inner.onclick = (e) => {
        if (!job.moving) return;
        const r = inner.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width * pg.w, y = pg.h - (e.clientY - r.top) / r.height * pg.h;
        job.fields.customer = S.manualParty(i, x, y);
        job.moving = false;
        showPrepare();
      };
      await S.renderPage(job.doc, i + 1, $('canvas', d), Math.min(box.clientWidth, 420));
    }
  }

  async function create() {
    const customer = $('#cname').value.trim();
    if (!customer) { toast('Enter the customer name'); $('#cname').focus(); return; }
    if (!job.fields.customer) { toast('Choose where the customer signs first'); return; }
    const email = $('#cemail').value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) { toast('Check the email address'); $('#cemail').focus(); return; }
    let bytes = job.bytes;
    if (job.fields.contractor && job.contractorSign) {
      if (!job.csig) { toast('Sign your side first (or uncheck it)'); $('#csigbtn').scrollIntoView({ block: 'center' }); return; }
      if (!(job.cname || '').trim()) { toast('Enter your name'); $('#cown').focus(); return; }
      LS.set('sign_cname_' + owner, job.cname.trim());
    }
    const done = busy('Creating the link…');
    try {
      if (job.fields.contractor && job.contractorSign) {
        bytes = await S.stamp(job.bytes, [{ fields: job.fields.contractor, sig: job.csig, name: job.cname.trim(), date: S.todayText() }], null);
      }
      const r = await S.api({
        action: 'create', pin: pin, pdf: S.bytesToB64(bytes), customer: customer, email: email,
        phone: $('#cphone').value.trim(), address: $('#caddr').value.trim(), title: job.info.title,
        pages: job.pages.length, fields: { customer: job.fields.customer, initials: job.fields.initials },
      }, 120000);
      done();
      if (!r.ok) { if (r.error === 'bad_pin') return logout(); toast(r.message || 'Could not create the link'); return; }
      job.created = r.agreement;
      showCreated();
    } catch (e) { done(); console.error(e); toast('No connection. Try again.'); }
  }

  function smsHref(a) {
    const first = a.customer.split(' ')[0];
    const body = 'Hi ' + first + ', here is your Attic Safe ' + (a.title || 'agreement').toLowerCase() + '. Please review it, initial each page and sign here: ' + a.link;
    const num = String(a.phone || '').replace(/[^\d+]/g, '');
    return 'sms:' + num + '?&body=' + encodeURIComponent(body);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Link copied'); }
    catch (e) { prompt('Copy this link:', text); }
  }

  async function emailIt(a, after) {
    const done = busy('Emailing ' + a.email + '…');
    try {
      const r = await S.api({ action: 'emailLink', pin: pin, id: a.id });
      done();
      if (!r.ok) return toast(r.message || 'Could not send the email');
      toast('Emailed to ' + a.email);
      if (after) after(r.agreement);
    } catch (e) { done(); toast('No connection. Try again.'); }
  }

  function showCreated() {
    const a = job.created;
    $('#view').innerHTML = '<div class="card"><h2>✅ Link ready for ' + esc(a.customer) + '</h2>' +
      '<div class="linkbox">' + esc(a.link) + '</div>' +
      '<div class="row-btns">' +
      '<a class="btn btn-green" href="' + esc(smsHref(a)) + '">Text it</a>' +
      (a.email ? '<button class="btn btn-navy" id="em">Email it for me</button>' : '') +
      '<button class="btn btn-ghost" id="cp">Copy link</button></div>' +
      '<p class="note">' + (a.email ? '“Email it for me” sends him a branded email with a <b>Review &amp; Sign</b> button. ' : '') + 'When he signs, you get the signed PDF by email and it\'s saved in Google Drive (Attic Safe Contracts / ' + esc(a.customer) + ').</p>' +
      '<p style="margin:14px 0 0"><a href="' + esc(a.link.replace('#', '?preview#')) + '" target="_blank" rel="noopener">Preview what he sees</a></p></div>' +
      '<button class="btn btn-ghost btn-block" id="another">Send another agreement</button>';
    $('#cp').onclick = () => copy(a.link);
    if ($('#em')) $('#em').onclick = () => emailIt(a, (n) => { job.created = n; });
    $('#another').onclick = () => { job = null; showPick(); };
  }

  async function showSent() {
    $('#view').innerHTML = '<div class="card"><div class="state" style="padding:30px"><div class="spinner"></div></div></div>';
    let r;
    try { r = await S.api({ action: 'list', pin: pin }); } catch (e) { $('#view').innerHTML = '<div class="card"><div class="warn">No connection.</div></div>'; return; }
    if (!r.ok) { if (r.error === 'bad_pin') return logout(); $('#view').innerHTML = '<div class="card"><div class="warn">' + esc(r.message || r.error) + '</div></div>'; return; }
    const list = r.agreements;
    if (!list.length) { $('#view').innerHTML = '<div class="card"><p class="note" style="text-align:center;margin:20px 0">No agreements sent yet.</p></div>'; return; }
    $('#view').innerHTML = '<div class="card" id="list"></div>';
    const box = $('#list');
    list.forEach((a) => {
      const st = a.status === 'signed' ? ['signed', 'Signed ' + fmt(a.signedAt)] : a.status === 'off' ? ['off', 'Turned off'] : a.opens ? ['opened', 'Opened' + (a.opens > 1 ? ' ' + a.opens + '×' : '') + ' · ' + fmt(a.lastOpenedAt)] : ['sent', 'Not opened yet'];
      const el = document.createElement('div');
      el.className = 'item';
      el.innerHTML = '<div class="who"><b>' + esc(a.customer) + '</b><small>' + esc(a.address || a.email || '') + '</small><small>Sent ' + fmt(a.createdAt) + ' by ' + esc(a.createdBy) + (a.emailedAt ? ' · emailed' : '') + '</small>' +
        '<div class="acts">' +
        (a.status === 'signed' ? '<a href="' + esc(a.signedUrl) + '" target="_blank" rel="noopener">Open signed PDF</a>' : '') +
        (a.status === 'sent' ? '<button data-a="copy">Copy link</button><a href="' + esc(smsHref(a)) + '">Text again</a>' + (a.email ? '<button data-a="email">Email again</button>' : '') + '<button data-a="off">Turn off link</button>' : '') +
        '<button data-a="del" class="del">Delete</button>' +
        '</div></div><span class="chip ' + st[0] + '">' + esc(st[1]) + '</span>';
      box.appendChild(el);
      el.querySelectorAll('[data-a]').forEach((b) => {
        b.onclick = async () => {
          const act = b.dataset.a;
          if (act === 'copy') return copy(a.link);
          if (act === 'email') return emailIt(a, () => showSent());
          if (act === 'del') {
            if (!window.confirm(deleteText(a))) return;
            const done = busy('Deleting…');
            try {
              const r = await S.api({ action: 'deleteAgreement', pin: pin, id: a.id });
              done();
              if (!r.ok) { if (r.error === 'bad_pin') return logout(); toast(r.message || 'Could not delete'); return; }
              toast(a.customer + ' was deleted');
            } catch (e) { done(); toast('No connection — nothing was deleted'); return; }
            return showSent();
          }
          if (act === 'off') {
            if (!confirmOff(a)) return;
            const done = busy('Turning off…');
            try { await S.api({ action: 'turnOff', pin: pin, id: a.id }); } catch (e) { /* shown below */ }
            done(); showSent();
          }
        };
      });
    });
  }

  function deleteText(a) {
    return 'Delete ' + a.customer + '’s agreement?\n\n' +
      (a.status === 'signed' ? 'This one is SIGNED. ' : '') +
      'The PDF' + (a.status === 'signed' ? 's (original and signed)' : '') + ' will be moved to Google Drive’s Trash (atticsafe@gmail.com). You can restore them from the Trash for 30 days.' +
      (a.status === 'sent' ? '\n\nThe signing link will stop working.' : '') +
      (a.status === 'signed' ? '\n\nThe signed copy that was emailed to office@atticsafe.com stays in that inbox.' : '');
  }

  function confirmOff(a) {
    // A plain confirm() is fine on the owner page.
    return window.confirm('Turn off the signing link for ' + a.customer + '? He won\'t be able to sign it anymore.');
  }

  if (pin && owner) main(); else showLogin();
})();
