import { MAIN, SLOTS, ROTATION, WAVES, warmupFor, LIFT_NAMES } from './data.js';

const STEP = { bar: 2.5, db: 2, db1: 2, kb: 4, machine: 2.5, cable: 2.5 };
export const BAR = 20;

export function roundLoad(w, type) {
  const s = STEP[type];
  if (!s) return null;
  if (type === 'bar') return Math.max(BAR, Math.round(w / s) * s);
  return Math.max(s, Math.round(w / s) * s);
}
export function unitOf(type) {
  return { db: 'kg / haltère', db1: 'kg', kb: 'kg', bar: 'kg', machine: 'kg', cable: 'kg' }[type] || '';
}
export const isLoaded = type => !!STEP[type];
const hasAll = (req, eq) => req.every(r => eq.includes(r));
const painful = (ex, pains) => (ex.tags || []).some(t => pains.includes(t));

export function epley(w, reps) { return reps <= 1 ? w : w * (1 + reps / 30); }

function refMax(profile, ref) {
  if (ref === 'pdc') return profile.bodyweight || 75;
  return profile.lifts[ref] || 50;
}

// Choix de la variante d'un mouvement principal selon le matériel
function pickMainVariant(lift, eq, pains) {
  const vs = MAIN[lift].variants.filter(v => hasAll(v.req, eq));
  return vs.find(v => !painful(v, pains)) || vs[0];
}

function mainBlock(profile, lift, role, eq, form, pains, forced) {
  const v = forced || pickMainVariant(lift, eq, pains);
  const hurt = painful(v, pains);
  const extraLoad = hurt ? .9 : 1;
  if (v.type === 'bar') {
    const wave = WAVES[profile.level] || WAVES.inter;
    let scheme;
    if (role === 'main') scheme = { ...wave[(profile.wave[lift] || 0) % 3] };
    else scheme = { sets: 3, reps: 10, pct: .6, rest: 120 };
    const sets = Math.max(2, scheme.sets + form.setDelta);
    const w = roundLoad(profile.lifts[lift] * scheme.pct * form.load * extraLoad, 'bar');
    const ex = {
      id: v.id, lift, role, name: v.name, type: 'bar', rest: scheme.rest, swappable: true,
      info: role === 'main'
        ? `Mouvement principal · semaine ${(profile.wave[lift] || 0) % 3 + 1}/3 de la vague · ${Math.round(scheme.pct * 100)} % du max estimé (${profile.lifts[lift]} kg)`
        : `Mouvement secondaire · ${Math.round(scheme.pct * 100)} % du max estimé`,
      sets: [],
    };
    for (const ws of warmupSets(w)) ex.sets.push({ ...ws, warmup: true, rest: 75 });
    for (let i = 0; i < sets; i++) {
      ex.sets.push({ reps: scheme.reps, w, rest: scheme.rest, amrap: role === 'main' && scheme.amrap && i === sets - 1 && form.level >= 3 });
    }
    if (hurt) ex.warn = 'Zone douloureuse sollicitée : charge réduite de 10 %. Arrêtez si la douleur augmente.';
    return ex;
  }
  // variante sans barre : traitée comme un accessoire en double progression
  const acc = { ...v, ref: lift, sets: 4, rest: 120 };
  const ex = accessoryBlock(profile, acc, form, `Remplace le ${LIFT_NAMES[lift].toLowerCase()} (variante sans barre)`);
  ex.lift = lift; ex.role = role; ex.swappable = true;
  if (hurt) ex.warn = 'Zone douloureuse sollicitée : allez-y prudemment.';
  return ex;
}

export function warmupSets(w) {
  if (w <= BAR + 5) return [{ reps: 10, w: BAR }];
  const out = [{ reps: 10, w: BAR }];
  for (const [p, r] of [[.5, 5], [.7, 3], [.85, 1]]) {
    const x = roundLoad(w * p, 'bar');
    if (x > out[out.length - 1].w && x < w) out.push({ reps: r, w: x });
  }
  return out;
}

export function accessoryBlock(profile, opt, form, info) {
  const mem = profile.acc[opt.id];
  let w = null;
  if (isLoaded(opt.type)) {
    w = mem?.w ?? roundLoad(refMax(profile, opt.ref) * opt.k, opt.type);
    if (form.load < 1) w = roundLoad(w * form.load, opt.type);
  }
  const reps = mem?.reps ?? opt.reps[0];
  const sets = Math.max(2, opt.sets + form.setDelta);
  return {
    id: opt.id, role: 'acc', name: opt.name, type: opt.type, rest: opt.rest, range: opt.reps, swappable: true,
    info: info || `${opt.sets} séries de ${opt.reps[0]} à ${opt.reps[1]} ${opt.type === 'sec' ? 's' : 'reps'} · quand toutes les séries atteignent ${opt.reps[1]}, la charge augmente`,
    sets: Array.from({ length: sets }, () => ({ reps, w, rest: opt.rest })),
  };
}

export function slotOptions(day, slotIdx, eq, pains) {
  return SLOTS[day][slotIdx].opts.filter(o => hasAll(o.req, eq) && !painful(o, pains));
}

const ACC_BY_DURATION = { 45: 2, 60: 3, 75: 4, 90: 5 };

export function generateMuscu(profile, { rot, eq, form, pains, duration }) {
  const r = ROTATION[rot];
  const defFor = key => (profile.custom || []).find(c => c.key === key && c.def);
  const mainOrCustom = (lift, role) => { const c = defFor(`main:${lift}`); return c ? customBlock(profile, c, form, { role, lift }) : mainBlock(profile, lift, role, eq, form, pains); };
  const exercises = [mainOrCustom(r.main, 'main')];
  if (r.second && duration >= 60) exercises.push(mainOrCustom(r.second, 'second'));
  let nAcc = (ACC_BY_DURATION[duration] ?? 3) - form.accDrop;
  if (!r.second && duration >= 60) nAcc += 1; // Pull et Legs : un accessoire de plus à la place du secondaire
  nAcc = Math.max(1, Math.min(nAcc, SLOTS[r.day].length));
  let added = 0;
  for (let i = 0; i < SLOTS[r.day].length && added < nAcc; i++) {
    const c = defFor(`${r.day}:${i}`);
    const opts = slotOptions(r.day, i, eq, pains);
    if (!opts.length && !c) continue;
    const ex = c ? customBlock(profile, c, form, { slot: i, slotName: SLOTS[r.day][i].slot }) : accessoryBlock(profile, opts[0], form);
    ex.slot = i; ex.slotName = SLOTS[r.day][i].slot;
    exercises.push(ex); added++;
  }
  return {
    kind: 'muscu', rot, key: r.key, title: `${r.emoji} ${r.label}`, day: r.day, duration, eq, pains,
    form, warmup: warmupFor(r.day), exercises, progress: form.load >= 1,
  };
}

// ---------- Variantes personnelles ----------
// profile.custom = [{ id, name, mode: 'load'|'bw'|'time', w, reps, sets, rest, how, key, def }]
// key : emplacement concerné (« main:bench », « push:2 »…), def : proposée par défaut à cet emplacement
export const slotKey = (session, ex) => (ex.role === 'main' || ex.role === 'second') && ex.lift ? `main:${ex.lift}` : `${session.day}:${ex.slot}`;
const MODE_TYPE = { load: 'machine', bw: 'bw', time: 'sec' };
export function customBlock(profile, cv, form, base = {}) {
  const mem = profile.acc[cv.id];
  const type = MODE_TYPE[cv.mode] || 'bw';
  let w = cv.mode === 'load' ? (mem?.w ?? cv.w ?? 0) : null;
  if (w != null && form.load < 1) w = Math.round(w * form.load * 2) / 2;
  const reps = mem?.reps ?? cv.reps;
  const sets = Math.max(1, cv.sets + (form.setDelta || 0));
  const unit = cv.mode === 'time' ? 's' : 'reps';
  return {
    id: cv.id, custom: true, role: base.role || 'acc', lift: base.lift, slot: base.slot, slotName: base.slotName,
    name: cv.name, type, rest: cv.rest, range: [cv.reps, cv.reps + (cv.mode === 'time' ? 15 : 4)], swappable: true,
    info: `Ma variante · ${cv.sets} × ${cv.reps} ${unit}${w ? ` à ${w} kg` : ''}`,
    sets: Array.from({ length: sets }, () => ({ reps, w, rest: cv.rest })),
  };
}
const customFor = (profile, key) => (profile.custom || []).filter(c => c.key === key);

// Catalogue complet indexé par identifiant (pour l'explication ❓ et les remplacements)
const ALL = new Map();
for (const m of Object.values(MAIN)) for (const v of m.variants) ALL.set(v.id, v);
for (const day of Object.values(SLOTS)) for (const sl of day) for (const o of sl.opts) if (!ALL.has(o.id)) ALL.set(o.id, o);
export const findExercise = (id, profile) => ALL.get(id) || (profile?.custom || []).find(c => c.id === id) || null;

// Toutes les options d'un exercice de la séance, avec leur disponibilité selon le matériel
export function swapChoices(session, idx) {
  const ex = session.exercises[idx];
  const list = (ex.role === 'main' || ex.role === 'second') && ex.lift
    ? MAIN[ex.lift].variants
    : ex.slot != null && session.day ? SLOTS[session.day][ex.slot].opts : [];
  const mine = customFor(session._profile || {}, slotKey(session, ex)).map(c => ({ ...c, req: [], custom: true, ok: true, hurt: false, current: c.id === ex.id, missing: [] }));
  return [...mine, ...list.map(o => ({ ...o, ok: hasAll(o.req, session.eq), hurt: painful(o, session.pains || []), current: o.id === ex.id,
    missing: o.req.filter(r => !session.eq.includes(r)) }))];
}
export function swapTo(profile, session, idx, optId) {
  const ex = session.exercises[idx];
  const cv = (profile.custom || []).find(c => c.id === optId);
  if (cv) { session.exercises[idx] = customBlock(profile, cv, session.form, ex); return true; }
  if ((ex.role === 'main' || ex.role === 'second') && ex.lift) {
    const v = MAIN[ex.lift].variants.find(x => x.id === optId); if (!v) return false;
    session.exercises[idx] = mainBlock(profile, ex.lift, ex.role, session.eq, session.form, session.pains || [], v);
    return true;
  }
  const opt = SLOTS[session.day][ex.slot].opts.find(o => o.id === optId); if (!opt) return false;
  const nx = accessoryBlock(profile, opt, session.form);
  nx.slot = ex.slot; nx.slotName = ex.slotName;
  session.exercises[idx] = nx;
  return true;
}

// Progression après la séance. Renvoie la liste des changements (texte).
export function applyMuscuProgress(profile, session) {
  const msgs = [];
  for (const ex of session.exercises) {
    const work = ex.sets.filter(s => !s.warmup);
    const done = work.filter(s => s.done);
    if (!done.length) continue;
    if (ex.role === 'main' && ex.type === 'bar') {
      if (!session.progress) { msgs.push(`${ex.name} : forme réduite, programme inchangé.`); continue; }
      const lift = ex.lift;
      const ok = work.every(s => s.done && (s.got ?? s.reps) >= s.reps);
      const inc = (lift === 'bench' || lift === 'ohp') ? 2.5 : 5;
      if (ok) {
        profile.fails[lift] = 0;
        const last = work[work.length - 1];
        if (last.amrap && (last.got ?? 0) > last.reps) {
          const est = epley(last.w, last.got);
          if (est > profile.lifts[lift] + inc) {
            const nv = roundLoad(Math.min(est, profile.lifts[lift] + 2 * inc), 'bar');
            msgs.push(`${LIFT_NAMES[lift]} : belle série max (${last.got} reps), max estimé ${profile.lifts[lift]} → ${nv} kg.`);
            profile.lifts[lift] = nv;
          }
        }
        profile.wave[lift] = (profile.wave[lift] || 0) + 1;
        if (profile.wave[lift] % 3 === 0) {
          profile.lifts[lift] += inc;
          msgs.push(`${LIFT_NAMES[lift]} : vague terminée ✅ max estimé +${inc} kg → ${profile.lifts[lift]} kg.`);
        } else msgs.push(`${LIFT_NAMES[lift]} : séance réussie, semaine suivante de la vague.`);
      } else {
        profile.fails[lift] = (profile.fails[lift] || 0) + 1;
        if (profile.fails[lift] >= 2) {
          profile.lifts[lift] = roundLoad(profile.lifts[lift] * .95, 'bar');
          profile.wave[lift] = 0; profile.fails[lift] = 0;
          msgs.push(`${LIFT_NAMES[lift]} : 2 échecs de suite, on recule de 5 % (${profile.lifts[lift]} kg) pour repartir.`);
        } else msgs.push(`${LIFT_NAMES[lift]} : répétitions manquées, on refait la même séance la prochaine fois.`);
      }
      continue;
    }
    if (ex.role === 'second') continue; // le secondaire suit le max du mouvement
    // Double progression des accessoires
    const w = done[done.length - 1].w;
    const reps = Math.min(...done.map(s => s.got ?? s.reps));
    const [lo, hi] = ex.range || [8, 12];
    const mem = { w, reps: Math.max(lo, reps) };
    if (done.length >= work.length && reps >= hi) {
      if (isLoaded(ex.type)) {
        mem.w = roundLoad(w + (STEP[ex.type] || 2.5) * (ex.type === 'machine' ? 2 : 1), ex.type);
        mem.reps = lo;
        msgs.push(`${ex.name} : haut de fourchette atteint, ${w} → ${mem.w} kg.`);
      } else {
        mem.reps = Math.min(hi, reps + 1);
        if (reps >= hi) msgs.push(`${ex.name} : maximum atteint, ajoutez du lest ou passez à une variante plus dure.`);
      }
    } else if (done.length >= work.length && reps < hi) {
      mem.reps = Math.min(hi, reps + 1);
    }
    if (session.progress || !profile.acc[ex.id]) profile.acc[ex.id] = mem;
  }
  return msgs;
}
