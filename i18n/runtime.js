/* Two languages: English and Bislama. The English words stay in the code, and are what is shown if a translation is missing. The Bislama comes from i18n/ in the project (see i18n/README.md): change it there, then run i18n/build.py.
   tr`Wind ${kn} kn` looks for "Wind {0} kn". tr`map.then2|Then here` looks for the key "map.then2", for words that need more than one translation. trd('Morning') looks up a word kept in English in a list. Nothing here needs internet, and nothing here is used in a calculation */
const LANG = (() => { const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k), BI = /*BI*/{}/*END*/, KEY = 'vss-lang', MEMO = new Map(), WORD = new Map(), miss = new Set(), busy = new Set(); let id = 'en'; try { if (localStorage.getItem(KEY) === 'bi') id = 'bi'; } catch (e) {}
  const fill = (t, a) => a.length ? t.replace(/\{(\d+)\}/g, (_, i) => a[i]) : t;
  const say = (k, en, a) => { let t = en; if (id === 'bi') { if (has(BI, k)) t = BI[k]; else miss.add(k); } return fill(t, a); };
  /* remembers how each line on the screen was made, so it can be made again in the other language */
  const note = (o, f, word) => { if (o && !o.includes('<')) { if (word) WORD.set(o, f); else { MEMO.delete(o); MEMO.set(o, f); if (MEMO.size > 9000) MEMO.delete(MEMO.keys().next().value); } } return o; };
  const re = s => { if (typeof s !== 'string') return s; const f = WORD.get(s) || MEMO.get(s); if (!f || busy.has(s)) return s; busy.add(s); try { return note(f(), f, WORD.has(s)); } finally { busy.delete(s); } };
  const tr = (s, ...a) => { let en = s[0]; for (let i = 0; i < a.length; i++) en += '{' + i + '}' + s[i + 1]; let k = en; const m = /^([a-z]+\d*\.\w+)\|/.exec(en); if (m) { k = m[1]; en = en.slice(m[0].length); } return note(say(k, en, a), () => say(k, en, a.map(re)), !a.length); };
  const trd = en => typeof en !== 'string' || !has(BI, en) ? en : note(say(en, en, []), () => say(en, en, []), true);
  const lz = o => { const q = Array.isArray(o) ? [] : {}; for (const k of Object.keys(o)) Object.defineProperty(q, k, { get: () => trd(o[k]), enumerable: true }); return q; };
  const join = (x, ...p) => { p = p.filter(Boolean); if (p.length < 2) return p[0] || ''; return note(p.join(x), () => p.map(re).join(x)); };
  /* a kept piece of page (the accuracy test): each run of words between tags. Numbers and units stay */
  const html = h => h.replace(/>([^<>]+)</g, (_, t) => { const m = /^(\d+) hours$/.exec(t), n = /^(\d+) of (\d+)$/.exec(t); return '>' + (m ? tr`${m[1]} hours` : n ? tr`${n[1]} of ${n[2]}` : /[a-z]{3}/.test(t) ? trd(t) : t) + '<'; });
  const ATT = ['aria-label', 'title', 'alt', 'placeholder'], own = n => !!(n.nodeType === 1 ? n : n.parentElement)?.closest('[translate=no],script,style'), texts = function* (root) { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let n; n = w.nextNode();) if (/[A-Za-z]{2}/.test(n.data) && !own(n)) yield n; };
  /* the words written in index.html itself */
  const FIX = []; const keep = root => { for (const n of texts(root)) { const t = n.data.trim(); if (has(BI, t)) FIX.push({ n, a: null, en: t, now: t }); } for (const e of root.querySelectorAll('[aria-label],[title],[alt],[placeholder]')) for (const a of ATT) { const t = e.getAttribute(a); if (t && has(BI, t) && !own(e)) FIX.push({ n: e, a, en: t, now: t }); } };
  const fixed = () => { for (const f of FIX) { const v = say(f.en, f.en, []); if (f.a) { if (f.n.getAttribute(f.a) === f.now) f.n.setAttribute(f.a, v); } else if (f.n.data.trim() === f.now) f.n.data = f.n.data.replace(f.now, () => v); f.now = v; } };
  /* whatever was not drawn again by the page: messages, tooltips, button names */
  const sweep = root => { for (const n of texts(root)) { const t = n.data.trim(), v = re(t); if (v !== t) n.data = n.data.replace(t, () => v); } for (const e of root.querySelectorAll('[aria-label],[title],[alt],[placeholder]')) if (!own(e)) for (const a of ATT) { const t = e.getAttribute(a); if (t) { const v = re(t); if (v !== t) e.setAttribute(a, v); } } };
  let redraw = () => {}; const btns = () => document.querySelectorAll('[data-lang]');
  const show = () => { document.documentElement.lang = id; for (const b of btns()) { b.textContent = id === 'bi' ? 'English' : 'Bislama'; b.lang = id === 'bi' ? 'en' : 'bi'; b.setAttribute('aria-label', id === 'bi' ? 'English. Jenisim lanwis' : 'Bislama. Change language'); } };
  const set = l => { if (l === id || l !== 'bi' && l !== 'en') return; id = l; try { localStorage.setItem(KEY, l); } catch (e) {} fixed(); try { redraw(); } finally { sweep(document.body); show(); } };
  const start = () => { keep(document.body); fixed(); show(); for (const b of btns()) b.onclick = () => set(id === 'bi' ? 'en' : 'bi'); };
  return { tr, trd, lz, note, re, join, html, set, start, keep, fixed, miss, has: k => has(BI, k), on: f => { redraw = f; }, get id() { return id; } }; })();
const { tr, trd, lz } = LANG; LANG.start();
