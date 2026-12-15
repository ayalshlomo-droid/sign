/* Attic Safe signing — shared code for the owner page and the customer page.
 * - finds where to sign/initial in a PDF (pdf.js)
 * - finger signature pad
 * - stamps initials, signatures, names and dates into the PDF (pdf-lib)
 */
(function () {
  'use strict';
  const C = window.SIGN_CONFIG || {};

  /* ---------------- small helpers ---------------- */
  const $ = (sel, el) => (el || document).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(body, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 90000);
    try {
      const r = await fetch(C.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctrl.signal, redirect: 'follow' });
      if (!r.ok) throw new Error('Server error ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector('script[data-src="' + src + '"]')) return resolve();
      const s = document.createElement('script');
      s.src = src; s.dataset.src = src; s.onload = () => resolve(); s.onerror = () => reject(new Error('Could not load ' + src));
      document.head.appendChild(s);
    });
  }
  async function pdfjs() {
    if (!window.pdfjsLib) await loadScript('lib/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
    return window.pdfjsLib;
  }
  async function pdflib() {
    if (!window.PDFLib) await loadScript('lib/pdf-lib.min.js');
    return window.PDFLib;
  }

  function todayText(d) {
    d = d || new Date();
    return (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear();
  }

  /* ---------------- find where to sign ---------------- */

  /** Reads every page: size + text pieces (PDF units, origin bottom-left). */
  async function readPdf(bytes) {
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      const view = p.view; // [x0, y0, x1, y1]
      const tc = await p.getTextContent();
      const items = tc.items.filter((it) => it.str && it.str.trim()).map((it) => {
        const t = it.transform;
        const size = Math.hypot(t[2], t[3]) || it.height || 10;
        return { str: it.str.trim(), x: t[4] - view[0], y: t[5] - view[1], w: it.width, h: size };
      });
      pages.push({ w: view[2] - view[0], h: view[3] - view[1], rotate: p.rotate || 0, items: items });
    }
    return { doc: doc, pages: pages };
  }

  function findItem(pages, re, pageIndex) {
    const order = pageIndex != null ? [pageIndex] : pages.map((_, i) => pages.length - 1 - i);
    for (const pi of order) {
      const it = pages[pi].items.find((t) => re.test(t.str));
      if (it) return { page: pi, it: it };
    }
    return null;
  }

  /** Signature, printed name and date spots for "Customer" or "Contractor". */
  function partyFields(pages, who) {
    const sigL = findItem(pages, new RegExp('^' + who + '\\s*signature', 'i'));
    if (!sigL) return null;
    const pg = pages[sigL.page];
    const L = sigL.it;
    let sig;
    const room = pg.w - 28 - (L.x + L.w + 6);
    if (room >= 95) sig = { page: sigL.page, x: L.x + L.w + 6, y: L.y - 17, w: Math.min(125, room), h: 36 };
    else sig = { page: sigL.page, x: L.x, y: L.y + L.h + 2, w: 160, h: 36 };

    let name = null;
    const nameL = findItem(pages, new RegExp('^' + who + '\\s*name', 'i'), sigL.page);
    if (nameL) name = { page: sigL.page, x: nameL.it.x, y: nameL.it.y - 12, w: 200, h: 12, size: 11 };

    let date = null;
    const dates = pg.items.filter((t) => /^date\b/i.test(t.str) && Math.abs(t.x - L.x) < 30 && t.y < L.y && L.y - t.y < 90);
    dates.sort((a, b) => b.y - a.y);
    if (dates.length) {
      const D = dates[0];
      date = { page: sigL.page, x: D.x + (/^date$/i.test(D.str) ? D.w : D.w) + 12, y: D.y + 2, w: 100, h: 12, size: 11 };
    } else {
      date = { page: sigL.page, x: sig.x, y: sig.y - 14, w: 100, h: 12, size: 11 };
    }
    return { sig: sig, name: name, date: date };
  }

  function overlaps(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }

  /** An "Initials" box on every page, where it does not cover any text. */
  function initialsBoxes(pages, avoid) {
    const W = 84, H = 30, M = 34;
    return pages.map((pg, i) => {
      const cands = [
        { x: pg.w - M - W, y: 22 },
        { x: M, y: 22 },
        { x: pg.w - M - W, y: pg.h - 22 - H - 10 },
        { x: pg.w - M - W, y: 60 },
      ];
      const blocks = pg.items.map((t) => ({ x: t.x - 2, y: t.y - t.h * 0.3 - 2, w: t.w + 4, h: t.h * 1.3 + 4 }))
        .concat((avoid || []).filter((b) => b && b.page === i));
      for (const c of cands) {
        const area = { x: c.x - 4, y: c.y - 4, w: W + 8, h: H + 16 }; // + the small "Initials" label above
        if (!blocks.some((b) => overlaps(area, b))) return { page: i, x: c.x, y: c.y, w: W, h: H };
      }
      return { page: i, x: cands[0].x, y: cands[0].y, w: W, h: H };
    });
  }

  function detect(pages) {
    const customer = partyFields(pages, 'customer') || partyFields(pages, 'owner') || partyFields(pages, 'client');
    const contractor = partyFields(pages, 'contractor') || partyFields(pages, 'company');
    const avoid = [];
    [customer, contractor].forEach((p) => { if (p) ['sig', 'name', 'date'].forEach((k) => p[k] && avoid.push(p[k])); });
    return { customer: customer, contractor: contractor, initials: initialsBoxes(pages, avoid) };
  }

  /** A signature spot the owner tapped by hand (PDF units). */
  function manualParty(page, x, y) {
    const sig = { page: page, x: x - 70, y: y - 18, w: 150, h: 38 };
    return { sig: sig, name: { page: page, x: sig.x, y: sig.y - 13, w: 200, h: 12, size: 11 }, date: { page: page, x: sig.x, y: sig.y - 27, w: 100, h: 12, size: 11 } };
  }

  /** Customer name, email … read from the agreement text. */
  function readInfo(pages) {
    const lines = [];
    pages.forEach((pg) => {
      const rows = {};
      pg.items.forEach((t) => { const k = Math.round(t.y); (rows[k] = rows[k] || []).push(t); });
      Object.keys(rows).sort((a, b) => b - a).forEach((k) => lines.push(rows[k].sort((a, b) => a.x - b.x).map((t) => t.str).join(' ')));
    });
    const text = lines.join('\n');
    const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : ''; };
    return {
      customer: pick(/^(?:owner|customer|client|homeowner)\s*(?:name)?\s*:\s*(.+)$/im),
      email: pick(/^(?:owner\s*|customer\s*)?e-?mail\s*:\s*(\S+@\S+)/im),
      phone: pick(/^(?:owner\s*|customer\s*)?(?:phone|cell|mobile)\s*:\s*([\d()+\-.\s]{7,})$/im),
      address: pick(/^(?:property|job|service)\s*address\s*:\s*(.+)$/im),
      title: /service agreement/i.test(text) ? 'Service Agreement' : 'Agreement',
    };
  }

  /* ---------------- show a page with overlays ---------------- */

  async function renderPage(doc, pageNo, canvas, cssWidth) {
    const page = await doc.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const scale = (cssWidth / base.width) * dpr;
    const vp = page.getViewport({ scale: scale });
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    canvas.style.width = '100%';
    canvas.style.aspectRatio = base.width + ' / ' + base.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
  }

  /** CSS position (in %) of a PDF-unit box on its page. */
  function boxCss(b, pg) {
    return 'left:' + (b.x / pg.w * 100) + '%;top:' + ((pg.h - b.y - b.h) / pg.h * 100) + '%;width:' + (b.w / pg.w * 100) + '%;height:' + (b.h / pg.h * 100) + '%';
  }

  /* ---------------- finger pad ---------------- */

  class Pad {
    constructor(canvas, opts) {
      this.c = canvas; this.opts = Object.assign({ width: 2.6, color: '#0b2a63' }, opts || {});
      this.strokes = []; this.cur = null;
      this.resize();
      const pos = (e) => { const r = this.c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      this.c.addEventListener('pointerdown', (e) => { e.preventDefault(); this.c.setPointerCapture(e.pointerId); this.cur = [pos(e)]; this.strokes.push(this.cur); this.draw(); this.onchange && this.onchange(); });
      this.c.addEventListener('pointermove', (e) => { if (!this.cur) return; e.preventDefault(); const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]; evs.forEach((ev) => this.cur.push(pos(ev))); this.draw(); });
      const end = () => { this.cur = null; this.onchange && this.onchange(); };
      this.c.addEventListener('pointerup', end); this.c.addEventListener('pointercancel', end);
    }
    resize() {
      const r = this.c.getBoundingClientRect();
      this.dpr = Math.min(window.devicePixelRatio || 1, 3);
      this.c.width = Math.max(1, Math.round(r.width * this.dpr)); this.c.height = Math.max(1, Math.round(r.height * this.dpr));
      this.cssW = r.width; this.cssH = r.height;
      this.draw();
    }
    isEmpty() { return this.strokes.reduce((n, s) => n + s.length, 0) < 4; }
    clear() { this.strokes = []; this.draw(); this.onchange && this.onchange(); }
    trace(ctx, k) {
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = this.opts.color; ctx.fillStyle = this.opts.color; ctx.lineWidth = this.opts.width * k;
      this.strokes.forEach((s) => {
        if (s.length === 1) { ctx.beginPath(); ctx.arc(s[0].x * k, s[0].y * k, this.opts.width * k * 0.6, 0, Math.PI * 2); ctx.fill(); return; }
        ctx.beginPath(); ctx.moveTo(s[0].x * k, s[0].y * k);
        for (let i = 1; i < s.length - 1; i++) {
          const mx = (s[i].x + s[i + 1].x) / 2, my = (s[i].y + s[i + 1].y) / 2;
          ctx.quadraticCurveTo(s[i].x * k, s[i].y * k, mx * k, my * k);
        }
        const l = s[s.length - 1]; ctx.lineTo(l.x * k, l.y * k); ctx.stroke();
      });
    }
    draw() {
      const ctx = this.c.getContext('2d');
      ctx.clearRect(0, 0, this.c.width, this.c.height);
      this.trace(ctx, this.dpr);
    }
    /** Transparent PNG, cropped to the ink. */
    toPNG() {
      if (!this.strokes.length) return null;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      this.strokes.forEach((s) => s.forEach((p) => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }));
      const pad = this.opts.width * 2 + 2, k = 3;
      x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      const cv = document.createElement('canvas');
      cv.width = Math.round((x1 - x0) * k); cv.height = Math.round((y1 - y0) * k);
      const ctx = cv.getContext('2d');
      ctx.translate(-x0 * k, -y0 * k);
      this.trace(ctx, k);
      return { url: cv.toDataURL('image/png'), w: cv.width, h: cv.height };
    }
  }

  /** Opens the bottom sheet with a pad. Resolves {png, name} or null. */
  function openPad(o) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'sheet-wrap';
      wrap.innerHTML =
        '<div class="sheet" role="dialog" aria-modal="true">' +
        '<div class="sheet-head"><b>' + esc(o.title) + '</b><button type="button" class="x" aria-label="Close">✕</button></div>' +
        (o.askName ? '<label class="fld">Full name<input type="text" class="nm" autocomplete="name" value="' + esc(o.name || '') + '"></label>' : '') +
        '<div class="pad-box ' + (o.kind || '') + '"><canvas></canvas><div class="pad-line"></div><div class="pad-hint">' + esc(o.hint || 'Draw with your finger') + '</div></div>' +
        (o.saved ? '<button type="button" class="link use-saved">Use my saved signature</button>' : '') +
        '<div class="sheet-btns"><button type="button" class="btn btn-ghost clr">Clear</button><button type="button" class="btn btn-green ok" disabled>' + esc(o.ok || 'Done') + '</button></div>' +
        '</div>';
      document.body.appendChild(wrap);
      document.body.classList.add('noscroll');
      requestAnimationFrame(() => wrap.classList.add('open'));
      const canvas = $('canvas', wrap);
      const pad = new Pad(canvas, { width: o.kind === 'initials' ? 3.2 : 2.6 });
      const okBtn = $('.ok', wrap), nm = $('.nm', wrap), hint = $('.pad-hint', wrap);
      const check = () => { okBtn.disabled = pad.isEmpty() || (nm && nm.value.trim().length < 2); hint.style.opacity = pad.isEmpty() ? 1 : 0; };
      pad.onchange = check; if (nm) nm.addEventListener('input', check);
      const onResize = () => pad.resize(); window.addEventListener('resize', onResize);
      const close = (val) => {
        window.removeEventListener('resize', onResize);
        wrap.classList.remove('open'); document.body.classList.remove('noscroll');
        setTimeout(() => wrap.remove(), 220);
        resolve(val);
      };
      $('.x', wrap).onclick = () => close(null);
      wrap.addEventListener('click', (e) => { if (e.target === wrap) close(null); });
      $('.clr', wrap).onclick = () => pad.clear();
      okBtn.onclick = () => close({ png: pad.toPNG(), name: nm ? nm.value.trim().replace(/\s+/g, ' ') : '' });
      const us = $('.use-saved', wrap);
      if (us) us.onclick = () => close({ png: o.saved, name: nm ? nm.value.trim() : '', saved: true });
      setTimeout(() => pad.resize(), 60);
      check();
    });
  }

  /* ---------------- stamp the PDF ---------------- */

  function winAnsi(s) {
    return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[‐-―]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
      .replace(/[^\x20-\x7E -ÿ]/g, '');
  }

  async function embedPng(pdf, png, cache) {
    if (!png) return null;
    if (cache[png.url]) return cache[png.url];
    const img = await pdf.embedPng(b64ToBytes(png.url.split(',')[1]));
    cache[png.url] = img;
    return img;
  }

  function drawFit(page, img, box, align) {
    const r = Math.min(box.w / img.width, box.h / img.height);
    const w = img.width * r, h = img.height * r;
    const x = align === 'left' ? box.x : box.x + (box.w - w) / 2;
    const y = align === 'left' ? box.y : box.y + (box.h - h) / 2;
    page.drawImage(img, { x: x, y: y, width: w, height: h });
  }

  function pageOf(pdf, b) {
    const page = pdf.getPage(b.page);
    const mb = page.getMediaBox();
    return { page: page, dx: mb.x, dy: mb.y };
  }
  const shift = (b, p) => Object.assign({}, b, { x: b.x + p.dx, y: b.y + p.dy });

  /**
   * who: { fields:{sig,name,date}, sig:png, name, date, initials:[png per page] | null }
   */
  async function stamp(bytes, parties, record) {
    const L = await pdflib();
    const pdf = await L.PDFDocument.load(bytes, { ignoreEncryption: true });
    const font = await pdf.embedFont(L.StandardFonts.Helvetica);
    const bold = await pdf.embedFont(L.StandardFonts.HelveticaBold);
    const mono = await pdf.embedFont(L.StandardFonts.Courier);
    const ink = L.rgb(0.04, 0.16, 0.39), gray = L.rgb(0.45, 0.47, 0.5), navy = L.rgb(0, 0.243, 0.376), green = L.rgb(0.47, 0.74, 0.38);
    const cache = {};

    for (const p of parties) {
      if (!p) continue;
      const f = p.fields;
      if (p.initials) {
        for (const b of p.initialsBoxes) {
          const png = p.initials[b.page];
          if (!png) continue;
          const pg = pageOf(pdf, b), bb = shift(b, pg);
          pg.page.drawText('Initials', { x: bb.x, y: bb.y + bb.h + 3, size: 6.5, font: font, color: gray });
          pg.page.drawLine({ start: { x: bb.x, y: bb.y - 1 }, end: { x: bb.x + bb.w, y: bb.y - 1 }, thickness: 0.5, color: gray });
          drawFit(pg.page, await embedPng(pdf, png, cache), { x: bb.x + 2, y: bb.y + 1, w: bb.w - 4, h: bb.h - 2 }, 'center');
        }
      }
      if (f.sig && p.sig) {
        const pg = pageOf(pdf, f.sig);
        drawFit(pg.page, await embedPng(pdf, p.sig, cache), shift(f.sig, pg), 'left');
      }
      if (f.name && p.name) {
        const pg = pageOf(pdf, f.name), b = shift(f.name, pg);
        pg.page.drawText(winAnsi(p.name), { x: b.x, y: b.y, size: f.name.size || 11, font: font, color: ink });
      }
      if (f.date && p.date) {
        const pg = pageOf(pdf, f.date), b = shift(f.date, pg);
        pg.page.drawText(winAnsi(p.date), { x: b.x, y: b.y, size: f.date.size || 11, font: font, color: ink });
      }
    }

    if (record) {
      const first = pdf.getPage(0).getSize();
      const page = pdf.addPage([first.width, first.height]);
      const W = first.width, H = first.height;
      let y = H - 50;
      if (record.logo) {
        try {
          const logo = await pdf.embedPng(record.logo);
          const h = 42, w = logo.width * h / logo.height;
          page.drawImage(logo, { x: 50, y: y - h + 8, width: w, height: h });
          y -= h + 14;
        } catch (e) { /* no logo */ }
      }
      page.drawRectangle({ x: 50, y: y - 4, width: W - 100, height: 3, color: green });
      y -= 34;
      page.drawText('Electronic Signature Record', { x: 50, y: y, size: 20, font: bold, color: navy });
      y -= 18;
      page.drawText('This page was added automatically when the document above was signed electronically.', { x: 50, y: y, size: 9.5, font: font, color: gray });
      y -= 30;
      const row = (k, v, mon) => {
        const kl = wrap(winAnsi(k), bold, 10, 150);
        kl.forEach((ln, i) => page.drawText(ln, { x: 50, y: y - i * 13, size: 10, font: bold, color: navy }));
        const lines = wrap(winAnsi(v || '-'), mon ? mono : font, mon ? 8.5 : 10, W - 260);
        lines.forEach((ln, i) => page.drawText(ln, { x: 210, y: y - i * 13, size: mon ? 8.5 : 10, font: mon ? mono : font, color: L.rgb(0.15, 0.15, 0.15) }));
        y -= 13 * Math.max(lines.length, kl.length) + 9;
      };
      const wrap = (text, f, size, maxW) => {
        const words = String(text).split(/(\s+)/); const out = []; let cur = '';
        words.forEach((w) => {
          const t = cur + w;
          if (f.widthOfTextAtSize(t, size) > maxW && cur.trim()) { out.push(cur.trim()); cur = w.trim(); } else cur = t;
          while (f.widthOfTextAtSize(cur, size) > maxW) { let n = cur.length; while (n > 1 && f.widthOfTextAtSize(cur.slice(0, n), size) > maxW) n--; out.push(cur.slice(0, n)); cur = cur.slice(n); }
        });
        if (cur.trim()) out.push(cur.trim());
        return out.length ? out : ['-'];
      };
      record.rows.forEach((r) => row(r[0], r[1], r[2]));
      y -= 10;
      const c = parties[0];
      if (c && c.sig) {
        page.drawText('Signature', { x: 50, y: y, size: 10, font: bold, color: navy });
        const sigImg = await embedPng(pdf, c.sig, cache);
        drawFit(page, sigImg, { x: 210, y: y - 34, w: 200, h: 46 }, 'left');
        y -= 62;
      }
      const ini = c && c.initials && c.initials.find(Boolean);
      if (ini) {
        page.drawText('Initials', { x: 50, y: y, size: 10, font: bold, color: navy });
        drawFit(page, await embedPng(pdf, ini, cache), { x: 210, y: y - 20, w: 90, h: 32 }, 'left');
        y -= 46;
      }
      page.drawText(winAnsi((record.footer || '')), { x: 50, y: 40, size: 8, font: font, color: gray });
    }
    pdf.setModificationDate(new Date());
    return await pdf.save();
  }

  async function sha256(bytes) {
    const h = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  window.SignCore = { $, esc, api, b64ToBytes, bytesToB64, readPdf, detect, manualParty, readInfo, renderPage, boxCss, Pad, openPad, stamp, todayText, sha256, pdfjs, pdflib, winAnsi };
})();
