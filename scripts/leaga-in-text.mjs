// Linkuri interne contextuale: leagă expresii DEJA existente în paragrafe spre articolul care le tratează.
// Nu schimbă niciun cuvânt. Idempotent (plafoanele țin cont de linkurile existente).
// Folosire: node scripts/leaga-in-text.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'articole');
const DRY = process.argv.includes('--dry');
const MAX_PE_SURSA = 8;   // linkuri în text per articol, cu tot cu cele existente
const MAX_SPRE_TINTA = 14; // peste atâtea surse, ținta nu mai are nevoie de altele

const PLAN = path.join(ROOT, '.planning', 'quick', 'articole-300', 'plan.json');
const plan = JSON.parse(fs.readFileSync(PLAN, 'utf8')).articole;
const ANCORE = path.join(ROOT, 'scripts', 'ancore.json');
const extra = fs.existsSync(ANCORE) ? JSON.parse(fs.readFileSync(ANCORE, 'utf8')) : {};

const STOP = new Set(['de', 'la', 'in', 'din', 'cu', 'a', 'al', 'ale', 'pe', 'pentru', 'un', 'o']);
const plat = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const radacina = w => w.length < 4 ? w : w.replace(/(urilor|urile|ului|ilor|elor|iile|uri|iei|ile|ele|ii|ei|ea|ia|ul|le|a|e|i|u)$/, '');
const cuvinte = s => [...s.matchAll(/[\p{L}\p{N}]+/gu)].map(m => ({ r: radacina(plat(m[0])), p: plat(m[0]), i: m.index, f: m.index + m[0].length }));

const files = fs.readdirSync(DIR).filter(f => f.endsWith('.html') && f !== 'index.html');
const html = Object.fromEntries(files.map(f => [f.slice(0, -5), fs.readFileSync(path.join(DIR, f), 'utf8')]));
const sectiune = Object.fromEntries(plan.map(a => [a.s, a.sec]));

// Expresiile fiecărei ținte: cuvântul-cheie din plan, slugul și ancorele scrise de mână.
const expresii = [];
for (const s of Object.keys(html)) {
  const k = plan.find(a => a.s === s)?.k;
  const lista = [k, s.replace(/-/g, ' '), ...(extra[s] || [])].filter(Boolean);
  for (const e of lista) {
    const t = cuvinte(e).filter(w => !STOP.has(w.p)).map(w => w.r);
    // Un singur cuvânt e prea vag dacă vine din slug; e acceptat doar din ancorele de mână.
    if (t.length >= 2 || (t.length === 1 && (extra[s] || []).includes(e))) expresii.push({ s, t });
  }
}

const inText = {}; // ținta -> surse care o leagă din paragrafe
const paragrafe = h => {
  const start = h.indexOf('<article');
  if (start < 0) return [];
  let fin = h.indexOf('</article>', start);
  for (const semn of ['class="sources"', 'class="disclaimer"', 'class="related"']) {
    const i = h.indexOf(semn, start); if (i > 0 && i < fin) fin = i;
  }
  return [...h.slice(start, fin).matchAll(/<(p|li)>([\s\S]*?)<\/\1>/g)].map(m => ({ i: start + m.index + m[1].length + 2, c: m[2] }));
};
const linkuri = c => [...c.matchAll(/href="(?:https:\/\/orthohub\.ro)?\/articole\/([a-z0-9-]+)/g)].map(m => m[1]);
const existente = {};
for (const [s, h] of Object.entries(html)) {
  existente[s] = new Set(paragrafe(h).flatMap(p => linkuri(p.c)));
  for (const t of existente[s]) (inText[t] ??= new Set()).add(s);
}
const inainte = Object.keys(html).map(s => inText[s]?.size || 0);

const gasite = []; // toate potrivirile posibile
for (const [sursa, h] of Object.entries(html)) {
  for (const [nr, p] of paragrafe(h).entries()) {
    // Doar textul din afara altor linkuri și a etichetelor.
    let poz = 0, inLink = 0;
    for (const bucata of p.c.split(/(<[^>]+>)/)) {
      const la = poz; poz += bucata.length;
      if (bucata.startsWith('<')) { if (/^<a[\s>]/.test(bucata)) inLink++; else if (bucata === '</a>') inLink--; continue; }
      if (inLink) continue;
      const w = cuvinte(bucata), c = w.filter(x => !STOP.has(x.p));
      for (const { s, t } of expresii) {
        if (s === sursa || existente[sursa].has(s)) continue;
        for (let i = 0; i + t.length <= c.length; i++) {
          if (!t.every((x, j) => c[i + j].r === x)) continue;
          const a = c[i].i, b = c[i + t.length - 1].f;
          if (/[.,;:!?()„”"«»–—]/.test(bucata.slice(a, b))) continue; // nu trece peste punctuație
          if (s === "durere-cervicala" && / în gât/i.test(bucata.slice(a, b))) continue; // „dureri în gât” = angină, nu cervicală
          gasite.push({ sursa, s, nr, a: p.i + la + a, b: p.i + la + b, n: t.length, text: bucata.slice(a, b) });
          break;
        }
      }
    }
  }
}

// Alocare: întâi țintele cele mai sărace; la egalitate, aceeași secțiune și expresia mai lungă.
const ales = [];
const peSursa = Object.fromEntries(Object.keys(html).map(s => [s, existente[s].size]));
const ocupat = {};
let rest = gasite;
for (let tinta = 1; tinta <= MAX_SPRE_TINTA; tinta++) {
  rest.sort((x, y) => (inText[x.s]?.size || 0) - (inText[y.s]?.size || 0)
    || (sectiune[y.s] === sectiune[y.sursa]) - (sectiune[x.s] === sectiune[x.sursa])
    || y.n - x.n || x.sursa.localeCompare(y.sursa) || x.a - y.a);
  for (const g of rest) {
    const o = (ocupat[g.sursa] ??= { tinte: new Set(), par: new Set() });
    if ((inText[g.s]?.size || 0) >= tinta || peSursa[g.sursa] >= MAX_PE_SURSA || o.tinte.has(g.s) || o.par.has(g.nr)) continue;
    o.tinte.add(g.s); o.par.add(g.nr); peSursa[g.sursa]++; (inText[g.s] ??= new Set()).add(g.sursa); ales.push(g);
  }
}

const peFisier = {};
for (const g of ales) (peFisier[g.sursa] ??= []).push(g);
for (const [s, l] of Object.entries(peFisier)) {
  let h = html[s];
  for (const g of l.sort((x, y) => y.a - x.a)) h = `${h.slice(0, g.a)}<a href="/articole/${g.s}">${h.slice(g.a, g.b)}</a>${h.slice(g.b)}`;
  if (!DRY) fs.writeFileSync(path.join(DIR, `${s}.html`), h);
}
const galeti = l => ({ '0': l.filter(n => !n).length, '1-2': l.filter(n => n > 0 && n < 3).length, '3-5': l.filter(n => n > 2 && n < 6).length, '6+': l.filter(n => n > 5).length });
console.log(`${DRY ? '[dry] ' : ''}linkuri noi: ${ales.length} în ${Object.keys(peFisier).length} articole`);
console.log('surse în text, înainte', galeti(inainte));
console.log('surse în text, după  ', galeti(Object.keys(html).map(s => inText[s]?.size || 0)));
if (process.argv.includes('--sarace')) console.log(Object.keys(html).filter(s => (inText[s]?.size || 0) < 3).map(s => `${s} | ${plan.find(a => a.s === s)?.k || ''}`).join('\n'));
if (process.argv.includes('--ancore')) console.log(ales.map(g => `${g.text} → ${g.s}`).sort().join('\n'));
