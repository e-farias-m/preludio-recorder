// test-graphics.js — render every diagram in js/graphics.js, check no crashes + SVG well-formed.

const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, 'js', f), 'utf8');

const sandbox = new Function(`
${read('curriculum.js')}
${read('graphics.js')}
return { Graphics, CURRICULUM, INSTRUMENT_ORDER };
`);
const { Graphics, CURRICULUM, INSTRUMENT_ORDER } = sandbox();

let pass = 0, fail = 0;
const failures = [];
function check(cond, msg) { if (cond) pass++; else { fail++; failures.push(msg); } }
function isSvg(s) { return typeof s === 'string' && s.startsWith('<svg') && s.endsWith('</svg>'); }

// staffSVG for a range of positions
for (let pos = -4; pos <= 12; pos++) {
  try {
    const svg = Graphics.staffSVG({ pos, accidental: null, clef: 'treble', accentColor: '#C4832A', width: 130 });
    check(isSvg(svg), `staffSVG pos=${pos} not svg`);
  } catch (e) { fail++; failures.push(`staffSVG pos=${pos} threw: ${e.message}`); }
}

// recorderFingeringSVG for every note lesson
for (const id of INSTRUMENT_ORDER) {
  const inst = CURRICULUM[id];
  if (!inst || !inst.lessons) continue;
  for (const l of inst.lessons) {
    if (l.type === 'song' || l.type === 'review') continue;
    if (!l.fingeringState) continue;
    try {
      const svg = Graphics.recorderFingeringSVG(l.fingeringState, inst.accentColor || '#C4832A', 130);
      check(isSvg(svg), `${id}/${l.id} recorderFingeringSVG not svg`);
    } catch (e) { fail++; failures.push(`${id}/${l.id} threw: ${e.message}`); }
  }
}

// instrumentIconSVG
for (const id of INSTRUMENT_ORDER) {
  try {
    const svg = Graphics.instrumentIconSVG(id, 56);
    check(isSvg(svg), `instrumentIconSVG ${id} not svg`);
  } catch (e) { fail++; failures.push(`icon ${id} threw: ${e.message}`); }
}

// fingeringSVG dispatcher
for (const id of INSTRUMENT_ORDER) {
  const inst = CURRICULUM[id];
  if (!inst || !inst.lessons) continue;
  for (const l of inst.lessons) {
    if (l.type === 'song' || l.type === 'review') continue;
    if (!l.fingeringState) continue;
    try {
      const svg = Graphics.fingeringSVG(inst.fingeringType, l.fingeringState, inst.accentColor || '#C4832A', 84);
      check(isSvg(svg), `${id}/${l.id} fingeringSVG not svg`);
    } catch (e) { fail++; failures.push(`${id}/${l.id} fingeringSVG threw: ${e.message}`); }
  }
}

// ── Melody staff draws every note, wraps, and highlights one ───────────────
{
  const notes = [
    { pos: -2, accidental: null }, { pos: -1, accidental: null },
    { pos: 0, accidental: null }, { pos: 1, accidental: '♭' },
    { pos: 2, accidental: null }, { pos: 3, accidental: null },
    { pos: 4, accidental: null }, { pos: 5, accidental: null },
  ];
  const svg = Graphics.melodySVG({ notes, highlightIndex: 3, clef: 'treble', accentColor: '#e0a020', width: 320 });
  check(isSvg(svg), 'melody staff is valid SVG');
  const heads = (svg.match(/<ellipse/g) || []).length;
  check(heads === notes.length, `melody staff should draw one notehead per note (got ${heads})`);
  const systems = (svg.match(/class="clef clef-treble"/g) || []).length;
  const wrapped = Graphics.melodySVG({ notes: notes.concat(notes, notes), clef: 'treble', accentColor: '#e0a020' });
  const wrappedSystems = (wrapped.match(/class="clef clef-treble"/g) || []).length;
  check(wrappedSystems >= 2, `a melody longer than one system wraps onto more staves (got ${wrappedSystems})`);
  check(svg.includes('#e0a020'), 'the highlighted note uses the accent colour');
  check(svg.includes('♭'), 'an accidental note prints its accidental');
  check(!svg.includes('undefined') && !svg.includes('NaN'), 'melody staff contains no undefined/NaN');
  check(Graphics.melodySVG({ notes: [], highlightIndex: 0 }) === '', 'an empty melody renders nothing');
}

// ── Melody staff engraves note values (quarter / half / whole) ─────────────
{
  const heads = svg => (svg.match(/<ellipse/g) || []).length;
  const headAt = (svg, i) => (svg.match(/<ellipse[^>]*>/g) || [])[i];
  const stems = svg => (svg.match(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="var\(--dg-ink\)" stroke-width="1.5"\/>/g) || []).filter(l => { const m = l.match(/x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/); return m[1] === m[3] && Math.abs(parseFloat(m[2]) - parseFloat(m[4])) < 40; }).length;
  const notes = [
    { pos: 0, accidental: null, duration: 1 },
    { pos: 2, accidental: null, duration: 2 },
    { pos: 4, accidental: null, duration: 4 },
  ];
  const svg = Graphics.melodySVG({ notes, accentColor: '#e0a020' });
  check(heads(svg) === 3, 'three-notes of mixed values draw three heads');
  check((headAt(svg, 0) || '').includes('fill="var(--dg-ink)"'), 'a quarter note is a filled notehead');
  check(!(headAt(svg, 1) || '').includes('fill="var(--dg-ink)"') && (headAt(svg, 1) || '').includes('fill="none"'), 'a half note is a hollow notehead');
  check(!(headAt(svg, 2) || '').includes('fill="var(--dg-ink)"') && (headAt(svg, 2) || '').includes('fill="none"'), 'a whole note is a hollow notehead');
  check(stems(svg) === 2, `quarter and half notes carry stems, whole does not (got ${stems(svg)})`);
  check(Graphics.melodySVG({ notes: [{ pos: 0 }] }).includes('fill="var(--dg-ink)"'), 'a note without a duration defaults to a filled quarter note');
  // A dotted quarter note (1.5 beats) carries a dot.
  check(Graphics.melodySVG({ notes: [{ pos: 2, duration: 1.5 }] }).includes('r="1.8"'), 'a dotted quarter note draws its dot');
  // Rests come from the engraved Bravura rest glyph, not a fake notehead.
  check(Graphics.melodySVG({ notes: [{ pos: 2, duration: 1 }], gaps: [1] }).includes('class="rest rest-quarter"'), 'a quarter rest is drawn from the engraved rest glyph');
  // The song's written tempo is drawn as a marking above the staff.
  check(Graphics.melodySVG({ notes: [{ pos: 2, duration: 1 }], bpm: 100 }).includes('\u2669=100'), 'the song tempo is drawn above the staff');
  // Ledger notes reach outside the staff, so the viewBox must grow with the
  // tune's range instead of clipping them at the edge.
  const deep = Graphics.melodySVG({ notes: [{ pos: -5, duration: 1 }], accentColor: '#e0a020' });
  const deepH = parseFloat(deep.match(/viewBox="0 0 [\d.]+ ([\d.]+)"/)[1]);
  const deepYs = [...deep.matchAll(/(?:cy|y1|y2|y)="(-?[\d.]+)"/g)].map(m => parseFloat(m[1]));
  check(deepYs.length > 0 && Math.max(...deepYs) <= deepH,
    `a low ledger note fits inside the viewBox (max y ${Math.max(...deepYs)} of ${deepH})`);
  const high = Graphics.melodySVG({ notes: [{ pos: 14, duration: 1 }], accentColor: '#e0a020' });
  const highH = parseFloat(high.match(/viewBox="0 0 [\d.]+ ([\d.]+)"/)[1]);
  const highYs = [...high.matchAll(/(?:cy|y1|y2|y)="(-?[\d.]+)"/g)].map(m => parseFloat(m[1]));
  check(highYs.length > 0 && Math.min(...highYs) >= 0 && Math.max(...highYs) <= highH,
    `a high ledger note fits inside the viewBox (y ${Math.min(...highYs)}..${Math.max(...highYs)} of ${highH})`);
}

// ── Ledger lines stop at the notehead ──────────────────────────────────────
// A note in a space hangs off the last line above it; nothing is drawn past
// the head. Low B (B3) is the space under the C4 ledger line, so it gets C4
// only — not an extra line at A3 underneath.
{
  const cases = [
    [-2, [-2]], [-3, [-2]], [-4, [-2, -4]], [-5, [-2, -4]], [-6, [-2, -4, -6]],
    [-1, []], [0, []], [8, []], [9, []], [10, [10]], [11, [10]], [12, [10, 12]],
  ];
  for (const [pos, want] of cases) {
    const got = Graphics.ledgerPositions(pos);
    check(JSON.stringify(got) === JSON.stringify(want),
      `pos ${pos} should have ledger lines ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }

  const b3 = Graphics.staffSVG({ pos: -3, clef: 'treble', accentColor: '#F2C24E', width: 130 });
  const ledgerYs = [...b3.matchAll(/<line x1="[\d.]+" y1="([\d.]+)" x2="[\d.]+" y2="[\d.]+" stroke="(?:#524F70|var\(--dg-ink-dim\))" stroke-width="1.5"\/>/g)]
    .map(m => Number(m[1]));
  const below = ledgerYs.filter(y => y > 140).sort((a, b) => a - b);
  check(JSON.stringify(below) === JSON.stringify([156]),
    `B3 should get exactly the C4 ledger line (got y=${JSON.stringify(below)})`);
  const noteY = 140 - (-3) * 8;
  check(!below.some(y => y > noteY), 'B3 should not have a ledger line under the notehead');
}

// ── Melody staff shows 4/4 and places bar lines on the beats ───────────────
{
  const barLines = svg => {
    const lines = svg.match(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="var\(--dg-ink\)" stroke-width="(1(?:\.0)?|3(?:\.0|\.5)?)"/g) || [];
    return lines.filter(l => {
      const m = l.match(/x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/);
      return m[1] === m[3] && Math.abs(parseFloat(m[2]) - parseFloat(m[4])) >= 40 && m[1] !== '16';
    }).length;
  };
  const q = n => Array.from({ length: n }, () => ({ pos: 2, accidental: null, duration: 1 }));
  const sig = Graphics.melodySVG({ notes: q(8), accentColor: '#e0a020' });
  check(sig.includes('>4</text>'), 'the 4/4 time signature is drawn');
  const sigTexts = (sig.match(/>4<\/text>/g) || []).length;
  check(sigTexts === 2, `the time signature shows two 4s (got ${sigTexts})`);
  check(barLines(sig) === 2, `8 quarter notes in 4/4 draw 2 bar lines (got ${barLines(sig)})`);
  check(barLines(Graphics.melodySVG({ notes: q(4), accentColor: '#e0a020' })) === 1,
    'a one-bar tune draws only the closing bar line');
  check(barLines(Graphics.melodySVG({ notes: q(3), accentColor: '#e0a020' })) === 1,
    'an incomplete pickup bar draws only the closing bar line');
  check(barLines(Graphics.melodySVG({ notes: q(5), accentColor: '#e0a020', pickup: 1 })) === 2,
    'a 1-beat pickup plus a full bar draws one interior bar line');
  const half = [{ pos: 2, duration: 1 }, { pos: 2, duration: 1 }, { pos: 2, duration: 1 }, { pos: 2, duration: 2 }];
  check(barLines(Graphics.melodySVG({ notes: half, accentColor: '#e0a020', pickup: 1 })) === 2,
    'a half note is never split by a bar line');
  // A short last system stops after its last bar instead of stretching an
  // empty staff across the full width.
  const staffEnds = svg => [...new Set(
    [...svg.matchAll(/<line x1="16" y1="([\d.]+)" x2="([\d.]+)" y2="\1"/g)].map(m => +m[2])
  )];
  const fiveBars = Graphics.melodySVG({ notes: q(20), accentColor: '#e0a020' });
  const ends = staffEnds(fiveBars);
  check(ends.length === 2 && ends[1] < ends[0],
    `the last system ends after its last bar (got ${JSON.stringify(ends)})`);
  const closing = [...fiveBars.matchAll(/<line x1="([\d.]+)"[^>]*stroke-width="3(?:\.0)?"/g)].map(m => +m[1]);
  check(closing.length === 1 && closing[0] === ends[1],
    `the closing bar line sits at the end of the short last system (got ${JSON.stringify(closing)})`);
  check(staffEnds(Graphics.melodySVG({ notes: q(16), accentColor: '#e0a020' }))[0] === 348,
    'a full last system still spans the whole staff width');
}

// ── Optional markings: repeats, articulations, dynamics, slurs ─────────────
{
  const q = n => Array.from({ length: n }, () => ({ pos: 2, accidental: null, duration: 1 }));
  const base = { notes: q(4), accentColor: '#e0a020' };
  const withRepeats = Graphics.melodySVG({ ...base, repeatStart: true, repeatEnd: true });
  check((withRepeats.match(/r="1.2"/g) || []).length >= 4, 'start and end repeat signs draw repeat dots');
  const withDyn = Graphics.melodySVG({ ...base, dynamics: [{ index: 0, text: 'f' }] });
  check(withDyn.includes('>f</text>'), 'a dynamic marking is drawn below the staff');
  const withArt = Graphics.melodySVG({ ...base, articulations: [{ index: 0, type: 'staccato' }] });
  check(withArt.includes('r="2.2"'), 'a staccato articulation dot is drawn');
  const withSlur = Graphics.melodySVG({ notes: q(2), accentColor: '#e0a020', slurs: [{ from: 0, to: 1 }] });
  check(withSlur.includes('stroke-width="1.5"') && withSlur.includes(' Q'), 'a slur arc is drawn between notes');
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) { failures.slice(0,30).forEach(f => console.log('  FAIL:', f)); process.exit(1); }
