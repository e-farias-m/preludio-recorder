const LS = { getItem: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, setItem: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }, removeItem: k => { try { localStorage.removeItem(k); } catch (e) {} } };
// i18n fallbacks for environments that load app.js without i18n.js
if (typeof t !== 'function') { var t = function(s){ return s; }; }
if (typeof initLang !== 'function') { var initLang = function(){}; }
if (typeof getLang !== 'function') { var getLang = function(){ return 'en'; }; }
if (typeof setLang !== 'function') { var setLang = function(){}; }
if (typeof TRANSLATIONS === 'undefined') { var TRANSLATIONS = { en:{}, pt:{} }; }
if (typeof LANG === 'undefined') { var LANG = 'en'; }

// app.js
// Application state machine and rendering for Preludio Recorder.
// Single delegated click listener drives all interaction via data-action.

var CHORD_FREQS = {
  'G':   [98.00, 123.47, 146.83],
  'D7':  [73.42, 92.50, 110.00, 130.81],
  'Am':  [110.00, 130.81, 164.81],
  'C':   [65.41, 82.41, 98.00],
  'G/B': [123.47, 146.83, 196.00]
};

const THEME_KEY = 'preludioRecorderTheme';
function getTheme() { return LS.getItem(THEME_KEY) || 'light'; }
// The wordmark has navy lettering, so dark screens use a light-lettered variant.
function logoSrc() { return getTheme() === 'light' ? 'logo.svg' : 'logo-dark.svg'; }
function applyTheme(theme) {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector && document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#F5F1EB' : '#0E0D1C');
  }
}
function setTheme(theme) { try { LS.setItem(THEME_KEY, theme); } catch (e) {} applyTheme(theme); }
function toggleTheme() { setTheme(getTheme() === 'light' ? 'dark' : 'light'); }

const APP = {
  screen: 'select',
  instrumentId: null,
  lessonIndex: 0,
  phase: 'present',
  quiz: null,
  play: { running: false, hasPlayed: false },
  progress: {},
  toolsOpen: false,
  toolTab: 'metronome',
  pickingInstrument: false,
  // Review session state
  reviewQueue: null,
  reviewIndex: 0,
  reviewCorrect: 0,
  reviewTotal: 0,
  // Song session state
  songNoteIndex: 0,
  songSpeed: getSavedSpeed(),
  quizQueue: [],
  quizIndex: 0,
  lookupId: null,
  lookupReturn: 'map',
  tutorialIndex: 0,
  sprint: null,
  sprintTimer: null,
  // Microphone capture on the play phase. `recorder` holds the live
  // MediaRecorder while a take is in progress; `recordingUrl` holds the blob
  // URL of the finished take so it can be played back and compared.
  recorder: null,
  recordingUrl: null,
};

const VERSION = '2.2.4';
const STORAGE_KEY = 'preludioRecorderProgress';
const NAME_KEY = 'preludioRecorderName';
const INSTRUMENT_KEY = 'preludioRecorderInstrument';
const IMPORTED_SONGS_KEY = 'preludioRecorderImportedSongs';

// Practice speed: a single multiplier applied to every count-in and song, so
// the count-in always runs at the same tempo the song will. 100% = the song's
// own written tempo. Range 50%–150%, 10% steps, persisted across sessions.
const SONG_SPEED_KEY = 'preludioRecorderSongSpeed';
const SPEED_MIN = 0.5;
const SPEED_MAX = 1.5;
const SPEED_STEP = 0.1;
function clampSpeed(v) {
  const n = Math.round((Number(v) || 1) / SPEED_STEP) * SPEED_STEP;
  return Math.max(SPEED_MIN, Math.min(SPEED_MAX, Number(n.toFixed(2))));
}
function getSavedSpeed() {
  try { return clampSpeed(LS.getItem(SONG_SPEED_KEY)); }
  catch (e) { return 1; }
}
function setSavedSpeed(v) {
  // localStorage may be unavailable (private mode); the in-memory APP value
  // still drives playback, so a failure here is harmless.
  try { LS.setItem(SONG_SPEED_KEY, String(v)); } catch (e) {}
}
// Milliseconds per beat at the current practice speed, given the song's own
// written tempo (baseBpm). The single source of truth for count-in and song.
function msPerBeatAt(baseBpm, speed) {
  const bpm = (Number(baseBpm) || 100) * (speed || 1);
  return 60000 / bpm;
}

// Last instrument the student opened — lets the home screen focus on one
// instrument instead of the full set until they ask to switch.
function getSavedInstrument() { return LS.getItem(INSTRUMENT_KEY) || ''; }
function setSavedInstrument(id) { LS.setItem(INSTRUMENT_KEY, id); }
function clearSavedInstrument() { LS.removeItem(INSTRUMENT_KEY); }

// First-sound guide has been seen per instrument (onboarding CTA state).
const FIRST_SOUND_KEY = 'preludioRecorderFirstSound';
function getFirstSoundSeenMap() {
  try { return JSON.parse(LS.getItem(FIRST_SOUND_KEY) || '{}') || {}; }
  catch (e) { return {}; }
}
function getFirstSoundSeen(instrumentId) { return !!getFirstSoundSeenMap()[instrumentId]; }
function markFirstSoundSeen(instrumentId) {
  const seen = getFirstSoundSeenMap();
  seen[instrumentId] = true;
  LS.setItem(FIRST_SOUND_KEY, JSON.stringify(seen));
}

const TUTORIAL_KEY = 'preludioRecorderTutorials';

function getTutorialSeen(instrumentId) {
  let seen = [];
  try { seen = JSON.parse(LS.getItem(TUTORIAL_KEY) || '[]'); } catch (e) {}
  return Array.isArray(seen) && seen.indexOf(instrumentId) !== -1;
}
function markTutorialSeen(instrumentId) {
  if (getTutorialSeen(instrumentId)) return;
  let seen = [];
  try { seen = JSON.parse(LS.getItem(TUTORIAL_KEY) || '[]'); } catch (e) {}
  if (!Array.isArray(seen)) seen = [];
  seen.push(instrumentId);
  LS.setItem(TUTORIAL_KEY, JSON.stringify(seen));
}

// Recorders are all fipple flutes — one shared first-sound guide.
const FIRST_SOUND_CONTENT = {
  recorder: {
    emoji: '\u{1F3B5}',
    title: 'Make your first sound',
    intro: 'On a recorder the sound starts with a gentle stream of air across the window — not by blowing hard.',
    steps: [
      'Hold the recorder level, lips soft around the mouthpiece.',
      'Cover every hole fully with the pads of your fingers — no gaps.',
      'Take a small, warm breath — like fogging up a mirror.',
      'Blow a thin, steady stream of air. Not too hard!',
      'Listen for a clear, steady tone — that is your sound.',
    ],
    tip: 'Squeaking? Check for leaking finger holes and ease off the air. No sound? Blow slightly harder and make sure the window is not blocked.',
  },
};

// ── ANALYTICS (local) ─────────────────────────────────────────────────────────
const ANALYTICS_KEY = 'preludioRecorderAnalytics';

function getStudentName() { return LS.getItem(NAME_KEY) || ''; }
function setStudentName(name) { LS.setItem(NAME_KEY, name); }

function recordLessonComplete(lessonId, type, xpGained, stars) {
  const events = getAnalyticsEvents();
  events.push({
    lessonId, type, xpGained, stars,
    timestamp: Date.now(),
    instrumentId: APP.instrumentId,
    studentName: getStudentName(),
  });
  LS.setItem(ANALYTICS_KEY, JSON.stringify(events));
}

function getAnalyticsEvents() {
  try { return JSON.parse(LS.getItem(ANALYTICS_KEY)) || []; }
  catch { return []; }
}

function showNamePrompt() {
  const overlay = document.createElement('div');
  overlay.className = 'name-overlay';
  overlay.innerHTML = `
    <div class="name-modal">
      <div style="display:flex;justify-content:flex-end;width:100%"><button class="theme-toggle" data-action="name-toggle-language" title="${t('Language')}">${getLang() === 'pt' ? 'PT' : getLang() === 'fr' ? 'FR' : 'EN'}</button></div>
      <div class="name-modal-icon"><img class="wordmark-logo-full" src="${logoSrc()}" alt="Preludio Recorder" style="height:56px" /></div>
      <div class="name-modal-title">${t('Welcome!')}</div>
      <div class="name-modal-sub">${t("What's your name?")}</div>
      <input type="text" class="name-input" placeholder="${t('Your name...')}" maxlength="50" autocomplete="off" />
      <button class="btn btn-primary btn-wide name-submit">${t('Start practicing')}</button>
    </div>`;
  document.body.appendChild(overlay);

  const input = overlay.querySelector('.name-input');
  const submit = overlay.querySelector('.name-submit');
  input.focus();

  function submitName() {
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    setStudentName(name);
    overlay.classList.add('fade-out');
    setTimeout(() => overlay.remove(), 300);
  }

  submit.addEventListener('click', submitName);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') submitName(); });
  overlay.querySelector('[data-action="name-toggle-language"]').addEventListener('click', () => {
    const cur = getLang();
    const next = cur === 'en' ? 'pt' : cur === 'pt' ? 'fr' : 'en';
    setLang(next);
    document.body.querySelector('.name-overlay')?.remove();
    showNamePrompt();
  });
}

// ── PRACTICE SPRINTS ───────────────────────────────────────────────────────
const SPRINT_SECONDS = 30;
const SPRINT_MODES = {
  SIGHT: 'sight',    // See a note on the staff, name it
  FINGER: 'finger',  // See a note name, pick its fingering
};

// ── MOTIVATION (streak, practice minutes, levels, badges) ──────────────────
const MOTIVATION_KEY = 'preludioRecorderMotivation';
const MAX_SESSION_SECONDS = 30 * 60; // ignore implausible idle stretches

function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function todayKey(d = new Date()) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function loadMotivation() {
  try {
    const raw = LS.getItem(MOTIVATION_KEY);
    APP.motivation = raw ? JSON.parse(raw) : null;
  } catch (e) { APP.motivation = null; }
  if (!APP.motivation || typeof APP.motivation !== 'object') APP.motivation = {};
  if (!APP.motivation.days) APP.motivation.days = {};
  if (!APP.motivation.badges) APP.motivation.badges = {};
  return APP.motivation;
}

function getMotivation() {
  return APP.motivation || loadMotivation();
}

function saveMotivation() {
  try {
    LS.setItem(MOTIVATION_KEY, JSON.stringify(APP.motivation));
  } catch (e) { /* storage unavailable — fail silently */ }
}

// Records `seconds` of practice on today's date.
function addPracticeSeconds(seconds) {
  const m = getMotivation();
  const k = todayKey();
  m.days[k] = (m.days[k] || 0) + seconds;
  saveMotivation();
  return m.days[k];
}

function getTotalPracticeSeconds() {
  const m = getMotivation();
  return Object.values(m.days).reduce((sum, s) => sum + (s || 0), 0);
}

// Number of consecutive days (ending today or yesterday) with any practice.
function getCurrentStreak(now = new Date()) {
  const m = getMotivation();
  const has = d => (m.days[todayKey(d)] || 0) > 0;
  const cursor = new Date(now);
  if (!has(cursor)) cursor.setDate(cursor.getDate() - 1); // streak survives until today ends
  let streak = 0;
  while (has(cursor)) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

// ── WEEKLY DIGEST ──────────────────────────────────────────────────────────
const DAY_ABBR = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DEFAULT_WEEKLY_GOAL = 60;
const WEEKLY_GOAL_OPTIONS = [30, 60, 120, 180];

function getWeeklyGoalMinutes() {
  const g = Number(getMotivation().weeklyGoalMinutes);
  return Number.isFinite(g) && g > 0 ? g : DEFAULT_WEEKLY_GOAL;
}

function setWeeklyGoalMinutes(minutes) {
  const g = Math.max(10, Math.min(600, Math.round(Number(minutes) || 0)));
  const m = getMotivation();
  m.weeklyGoalMinutes = g;
  saveMotivation();
  return g;
}

function getWeekStart(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return d;
}

function getWeekKey(now = new Date()) {
  return todayKey(getWeekStart(now));
}

function getWeekDays(now = new Date()) {
  const m = getMotivation();
  const start = getWeekStart(now);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = todayKey(d);
    days.push({ key, label: DAY_ABBR[i], seconds: m.days[key] || 0 });
  }
  return days;
}

function digestHeadline(activeDays, totalMinutes) {
  if (activeDays === 0) return t('No practice logged this week — pick a lesson to start.');
  if (activeDays <= 2) return tFill('Nice start — {minutes} minute{plural} this week.', { minutes: totalMinutes, plural: totalMinutes === 1 ? '' : 's' });
  if (activeDays <= 4) return tFill('Solid week — you practiced {days} days!', { days: activeDays });
  return tFill('Amazing week — you showed up {days} days!', { days: activeDays });
}

function buildWeeklyDigest(name, now = new Date()) {
  const days = getWeekDays(now);
  const m = getMotivation();
  const weekSeconds = days.reduce((a, d) => a + d.seconds, 0);
  const activeDays = days.filter(d => d.seconds > 0).length;
  const best = days.reduce((b, d) => (d.seconds > b.seconds ? d : b), days[0]);
  const startMs = getWeekStart(now).getTime();
  const endMs = startMs + 7 * 86400000;
  const badges = BADGES.filter(b => {
    const iso = m.badges[b.id];
    if (!iso) return false;
    const tt = Date.parse(iso);
    return tt >= startMs && tt < endMs;
  });
  const weekKey = getWeekKey(now);
  const totalMinutes = Math.round(weekSeconds / 60);
  const goalMinutes = getWeeklyGoalMinutes();
  return {
    student: name || 'Student',
    weekKey,
    seen: m.digestSeen === weekKey,
    weekStart: days[0].key,
    weekEnd: days[6].key,
    days: days.map(d => ({ label: d.label, key: d.key, minutes: Math.round(d.seconds / 60) })),
    totalMinutes,
    activeDays,
    bestDayLabel: best.seconds > 0 ? best.label : null,
    bestDayMinutes: Math.round(best.seconds / 60),
    headline: digestHeadline(activeDays, Math.round(weekSeconds / 60)),
    streak: getCurrentStreak(now),
    level: getLevel(),
    badges,
    badgeTotal: BADGES.length,
    goalMinutes,
    goalMet: totalMinutes >= goalMinutes,
    goalRemaining: Math.max(goalMinutes - totalMinutes, 0),
    goalPct: goalMinutes ? Math.min(100, Math.round((totalMinutes / goalMinutes) * 100)) : 0,
  };
}

function shouldRemindDigest(now = new Date()) {
  const m = getMotivation();
  const weekKey = getWeekKey(now);
  if (m.digestSeen === weekKey || m.digestReminded === weekKey) return false;
  return getWeekDays(now).some(d => d.seconds > 0);
}

function formatDigestText(d) {
  const lines = [];
  lines.push(t('Practice report — {student}').replace('{student}', d.student));
  lines.push(d.weekStart + ' → ' + d.weekEnd);
  lines.push('');
  lines.push(d.headline);
  lines.push(tFill('Level {level} · {streak}-day streak · {minutes} min across {days} day{plural}', { level: d.level, streak: d.streak, minutes: d.totalMinutes, days: d.activeDays, plural: d.activeDays === 1 ? '' : 's' }));
  lines.push('');
  lines.push(t('Daily practice (minutes)'));
  d.days.forEach(x => lines.push('  ' + x.label + ' ' + x.minutes));
  if (d.bestDayLabel) lines.push(tFill('Best day: {label} · {minutes} min', { label: t(d.bestDayLabel), minutes: d.bestDayMinutes }));
  lines.push('');
  lines.push(t('Weekly goal') + ': ' + (d.goalMet ? tFill('\u2713 Goal met — {total} of {goal} min!', { total: d.totalMinutes, goal: d.goalMinutes }) : tFill('{remaining} min to reach your {goal}-minute goal', { remaining: d.goalRemaining, goal: d.goalMinutes })));
  if (d.badges.length) {
    lines.push('');
    lines.push(t('New badges this week'));
    d.badges.forEach(b => lines.push('  ' + b.icon + ' ' + t(b.name)));
  }
  return lines.join('\n');
}

function renderDigestCard(name, now = new Date()) {
  if (APP.digestDismissed) return '';
  const d = buildWeeklyDigest(name, now);
  if (d.activeDays === 0) return '';
  const max = Math.max.apply(null, d.days.map(x => x.minutes).concat(1));
  const today = todayKey(now);
  const bars = d.days.map(x => {
    const h = x.minutes > 0 ? Math.max(Math.round((x.minutes / max) * 100), 10) : 4;
    const isToday = x.key === today;
    return `<div class="digest-col">
      <div class="digest-bar${isToday ? ' digest-bar-today' : ''}" style="height:${h}%"></div>
      <span class="digest-col-label${isToday ? ' digest-col-today' : ''}">${x.label[0]}</span>
    </div>`;
  }).join('');
  const pill = d.seen ? '' : `<span class="digest-new">${t('New')}</span>`;
  return `
    <div class="digest-card" data-action="open-digest">
      <div class="digest-card-head">
        <div class="digest-card-title">${t('This week in music')} ${pill}</div>
        <div class="digest-card-head-right">
          <div class="digest-card-min">${d.totalMinutes} min</div>
          <button class="digest-dismiss" data-action="dismiss-digest" title="Hide for now" aria-label="Hide weekly progress">\u2715</button>
        </div>
      </div>
      <div class="digest-card-headline">${escapeHtml(d.headline)}</div>
      <div class="digest-bars">${bars}</div>
      <div class="digest-goal">
        <div class="digest-goal-track"><div class="digest-goal-fill${d.goalMet ? ' digest-goal-met' : ''}" style="width:${d.goalPct}%"></div></div>
        <span class="digest-goal-text">${d.goalMet ? '\u2713 ' : ''}${d.totalMinutes}/${d.goalMinutes} min goal</span>
      </div>
    </div>`;
}

function renderDigestScreen(now = new Date()) {
  const d = buildWeeklyDigest(getStudentName(), now);
  const max = Math.max.apply(null, d.days.map(x => x.minutes).concat(1));
  const today = todayKey(now);
  const bars = d.days.map(x => {
    const h = x.minutes > 0 ? Math.max(Math.round((x.minutes / max) * 100), 10) : 4;
    const isToday = x.key === today;
    return `<div class="digest-col">
      <div class="digest-bar${isToday ? ' digest-bar-today' : ''}" style="height:${h}%"></div>
      <span class="digest-col-label${isToday ? ' digest-col-today' : ''}">${t(x.label)}</span>
      <span class="digest-col-min">${x.minutes}</span>
    </div>`;
  }).join('');
  const badges = d.badges.length
    ? d.badges.map(b => `<span class="report-badge">${b.icon} ${escapeHtml(t(b.name))}</span>`).join('')
    : `<span class="report-badge-empty">${t('No new badges this week')}</span>`;
  const goalChips = WEEKLY_GOAL_OPTIONS.map(g =>
    `<button class="digest-goal-chip${g === d.goalMinutes ? ' active' : ''}" data-action="set-weekly-goal" data-goal="${g}">${tFill('{n} min', { n: g })}</button>`
  ).join('');
  const goalStatus = d.goalMet
    ? tFill('\u2713 Goal met — {total} of {goal} min!', { total: d.totalMinutes, goal: d.goalMinutes })
    : tFill('{remaining} min to reach your {goal}-minute goal', { remaining: d.goalRemaining, goal: d.goalMinutes });
  return `
    <div class="screen active digest-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="close-digest">\u2190</button>
        <div class="header-title">${t('Weekly digest')}</div>
      </div>
      <div class="lesson-body">
        <div class="report-hero">
          <div class="report-avatar">${getAvatar()}</div>
          <div>
            <div class="report-name">${escapeHtml(d.student)}</div>
            <div class="report-date">${d.weekStart} \u2192 ${d.weekEnd}</div>
          </div>
        </div>
        <div class="digest-headline">${escapeHtml(d.headline)}</div>
        <div class="report-stats">
          <div class="report-stat"><b>${d.totalMinutes}</b><span>${t('Minutes')}</span></div>
          <div class="report-stat"><b>${d.activeDays}</b><span>${t('Active days')}</span></div>
          <div class="report-stat"><b>${d.streak}</b><span>${t('Day streak')}</span></div>
          <div class="report-stat"><b>${d.level}</b><span>${t('Level')}</span></div>
        </div>
        <div class="report-section-label">${t('Daily practice (minutes)')}</div>
        <div class="digest-bars digest-bars-tall">${bars}</div>
        ${d.bestDayLabel ? `<div class="digest-best">${tFill('Best day: {label} \u00b7 {minutes} min', { label: t(d.bestDayLabel), minutes: d.bestDayMinutes })}</div>` : ''}
        <div class="report-section-label">${t('Weekly goal')}</div>
        <div class="digest-goal-track digest-goal-track-lg"><div class="digest-goal-fill${d.goalMet ? ' digest-goal-met' : ''}" style="width:${d.goalPct}%"></div></div>
        <div class="digest-goal-status">${goalStatus}</div>
        <div class="digest-goal-options">${goalChips}</div>
        <div class="report-section-label">${t('New badges this week')}</div>
        <div class="report-badges">${badges}</div>
        <div class="report-actions">
          <button class="btn btn-primary" data-action="copy-digest">${t('Copy recap')}</button>
          <button class="btn btn-secondary" data-action="print-digest">${t('Print')}</button>
        </div>
      </div>
    </div>`;
}

function getTotalXp() {
  return Object.values(APP.progress).reduce((sum, p) => sum + (p.xp || 0), 0);
}

function getLevel(xp = getTotalXp()) {
  return Math.floor(xp / 100) + 1;
}

function getAvatar(level = getLevel()) {
  if (level >= 12) return '\u{1F451}'; // crown
  if (level >= 8) return '\u{1F3C5}';  // medal
  if (level >= 5) return '\u{1F3BA}';  // brass
  if (level >= 3) return '\u{1F3B6}';  // notes
  return '\u{1F331}';                  // seedling
}

const BADGES = [
  { id: 'first-steps', icon: '\u{1F331}', name: 'First Steps', desc: 'Complete your first lesson' },
  { id: 'first-song', icon: '\u{1F3B5}', name: 'First Song', desc: 'Complete a song' },
  { id: 'full-scale', icon: '\u{1F3BC}', name: 'Full Scale', desc: 'Learn every note on an instrument' },
  { id: 'streak-3', icon: '\u{1F525}', name: 'On a Roll', desc: 'Practice 3 days in a row' },
  { id: 'streak-7', icon: '\u{1F525}', name: 'Week Strong', desc: 'Practice 7 days in a row' },
  { id: 'marathon', icon: '\u{23F1}', name: 'Marathon', desc: 'Practice for 30 minutes in total' },
  { id: 'xp-500', icon: '\u{2B50}', name: 'Rising Star', desc: 'Earn 500 XP' },
  { id: 'quick-fingers', icon: '\u{26A1}', name: 'Quick Fingers', desc: 'Score 15 in a Finger gym sprint' },
  { id: 'plan-complete', icon: '\u{1F3AF}', name: 'Planner', desc: 'Finish a full practice plan' },
];

// Aggregate cross-instrument stats used for badges.
function getStats() {
  let notesCompleted = 0, songsCompleted = 0, fullScales = 0, bestFinger = 0;
  for (const id of INSTRUMENT_ORDER) {
    const prog = APP.progress[id];
    if (!prog) continue;
    let noteCount = 0, totalNotes = 0;
    (CURRICULUM[id].lessons || []).forEach(l => {
      if (!isSongLesson(l) && !isReviewLesson(l)) totalNotes++;
      if (!prog.completed || !prog.completed[l.id]) return;
      if (isSongLesson(l)) songsCompleted++;
      else if (!isReviewLesson(l)) { notesCompleted++; noteCount++; }
    });
    if (totalNotes > 0 && noteCount >= totalNotes) fullScales++;
    if (prog.sprints && prog.sprints[SPRINT_MODES.FINGER] > bestFinger) {
      bestFinger = prog.sprints[SPRINT_MODES.FINGER];
    }
  }
  return {
    notesCompleted,
    songsCompleted,
    fullScales,
    bestFinger,
    streak: getCurrentStreak(),
    totalSeconds: getTotalPracticeSeconds(),
    xp: getTotalXp(),
    plansCompleted: getMotivation().plansCompleted || 0,
  };
}

function badgeEarned(id, stats) {
  switch (id) {
    case 'first-steps': return stats.notesCompleted >= 1;
    case 'first-song': return stats.songsCompleted >= 1;
    case 'full-scale': return stats.fullScales >= 1;
    case 'streak-3': return stats.streak >= 3;
    case 'streak-7': return stats.streak >= 7;
    case 'marathon': return stats.totalSeconds >= 1800;
    case 'xp-500': return stats.xp >= 500;
    case 'quick-fingers': return stats.bestFinger >= 15;
    case 'plan-complete': return stats.plansCompleted >= 1;
    default: return false;
  }
}

// Awards any newly-earned badges. Returns their definitions (optionally toasts).
function evaluateBadges(opts = {}) {
  const m = getMotivation();
  const stats = getStats();
  const newly = [];
  BADGES.forEach(b => {
    if (!m.badges[b.id] && badgeEarned(b.id, stats)) {
      m.badges[b.id] = new Date().toISOString();
      newly.push(b);
    }
  });
  if (newly.length) {
    saveMotivation();
    if (opts.toast && typeof showToast === 'function') {
      showToast(`${newly[0].icon} ${t('Badge unlocked:')} ${newly[0].name}`);
    }
  }
  return newly;
}

function hasBadge(id) {
  return !!getMotivation().badges[id];
}

// ── SESSION TIMING ─────────────────────────────────────────────────────────
function startSession() {
  if (APP.sessionStart) return;
  APP.sessionStart = Date.now();
}

function endSession() {
  if (!APP.sessionStart) return;
  const seconds = Math.min(Math.round((Date.now() - APP.sessionStart) / 1000), MAX_SESSION_SECONDS);
  APP.sessionStart = null;
  if (seconds >= 5) addPracticeSeconds(seconds);
  evaluateBadges({ toast: true });
}

// ── SKILLS (spaced repetition) ─────────────────────────────────────────────
// Every answered question updates a per-note skill record. The daily plan is
// regenerated from these skills, prioritising notes with low accuracy and
// notes that have not been seen for a while (a light spaced-repetition model).
function getSkill(instrumentId, noteId) {
  const prog = getInstrumentProgress(instrumentId);
  if (!prog.skills) prog.skills = {};
  if (!prog.skills[noteId]) {
    // Existing students predate skills tracking; seed from quiz mastery so
    // their accuracy history isn't lost.
    const mastery = prog.mastery[noteId] || 0;
    prog.skills[noteId] = { correct: mastery, wrong: 0, streak: 0, lastSeen: 0 };
  }
  return prog.skills[noteId];
}

function recordSkill(instrumentId, noteId, correct) {
  const s = getSkill(instrumentId, noteId);
  if (correct) { s.correct++; s.streak = (s.streak || 0) + 1; }
  else { s.wrong++; s.streak = 0; }
  s.lastSeen = Date.now();
  saveProgress();
  return s;
}

function noteWeakness(instrumentId, noteId, now = Date.now()) {
  const s = getSkill(instrumentId, noteId);
  const attempts = s.correct + s.wrong;
  const accuracy = attempts ? s.correct / attempts : 0.5;
  const days = s.lastSeen ? (now - s.lastSeen) / 86400000 : 7;
  const overdue = Math.min(days, 7) / 7;
  return (1 - accuracy) * 0.7 + overdue * 0.3;
}

// Accuracy for display; null until the note has actually been attempted.
function getNoteAccuracy(instrumentId, noteId) {
  const s = getSkill(instrumentId, noteId);
  const attempts = s.correct + s.wrong;
  return { attempts, accuracy: attempts ? s.correct / attempts : null };
}

// The learned notes most in need of work, weakest first.
function getWeakestNotes(instrumentId, count = 3) {
  const now = Date.now();
  return getLearnedNotes(instrumentId)
    .map(l => ({
      lesson: l,
      weakness: noteWeakness(instrumentId, l.id, now),
      ...getNoteAccuracy(instrumentId, l.id),
    }))
    .sort((a, b) => b.weakness - a.weakness)
    .slice(0, count);
}

// Weighted pick that biases drills toward weaker notes without ever ignoring
// the others (every note keeps a small floor weight).
function pickWeightedNote(instrumentId, pool) {
  if (!pool.length) return null;
  const now = Date.now();
  const weights = pool.map(l => 0.2 + noteWeakness(instrumentId, l.id, now));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// ── ADAPTIVE PRACTICE PLAN ─────────────────────────────────────────────────
function generatePlan(instrumentId, now = Date.now()) {
  const learned = getLearnedNotes(instrumentId);
  const items = [];
  if (learned.length === 0) return { date: todayKey(new Date(now)), items };

  const ranked = learned
    .map(l => ({ l, w: noteWeakness(instrumentId, l.id, now) }))
    .sort((a, b) => b.w - a.w);

  ranked.slice(0, learned.length >= 3 ? 2 : 1).forEach(({ l, w }) => {
    items.push({
      id: 'note:' + l.id,
      type: 'note',
      targetId: l.id,
      reason: w >= 0.55 ? t('Shaky — needs review') : t('Keep it fresh'),
    });
  });

  if (learned.length >= 2) {
    const sight = getSprintBest(instrumentId, SPRINT_MODES.SIGHT);
    const finger = getSprintBest(instrumentId, SPRINT_MODES.FINGER);
    const mode = finger <= sight ? SPRINT_MODES.FINGER : SPRINT_MODES.SIGHT;
    items.push({ id: 'sprint:' + mode, type: 'sprint', mode, reason: t('Build speed') });
  }

  const inst = getInstrument(instrumentId);
  const prog = getInstrumentProgress(instrumentId);
  const songs = inst.lessons.filter(s =>
    isSongLesson(s) && isLessonUnlocked(instrumentId, CURRICULUM[instrumentId].lessons.indexOf(s)));
  const song = songs.find(s => !prog.completed[s.id]) || songs[0];
  if (song) {
    items.push({ id: 'song:' + song.id, type: 'song', targetId: song.id, reason: t('Apply your notes') });
  }

  return { date: todayKey(new Date(now)), items };
}

// Today's plan is generated once and then persists for the day, so checkboxes
// and ordering stay stable across visits.
function getTodayPlan(instrumentId, now = Date.now()) {
  const prog = getInstrumentProgress(instrumentId);
  const key = todayKey(new Date(now));
  if (!prog.plan || prog.plan.date !== key) {
    prog.plan = generatePlan(instrumentId, now);
    saveProgress();
  }
  return prog.plan;
}

function isPlanComplete(instrumentId) {
  const prog = getInstrumentProgress(instrumentId);
  const items = prog.plan && prog.plan.items;
  return !!items && items.length > 0 && items.every(i => i.done);
}

// Marks matching plan items done; when the whole plan is finished, awards bonus
// XP and records it for the plan badge.
function markPlanItemDone(instrumentId, type, target) {
  const prog = APP.progress[instrumentId];
  if (!prog || !prog.plan || !prog.plan.items) return;
  let changed = false;
  prog.plan.items.forEach(it => {
    if (it.done) return;
    const matches = it.type === type &&
      (it.type === 'sprint' ? it.mode === target : it.targetId === target);
    if (matches) { it.done = true; changed = true; }
  });
  if (!changed) return;
  saveProgress();
  if (prog.plan.items.every(i => i.done) && !prog.plan.completed) {
    completePlan(instrumentId);
  }
}

function completePlan(instrumentId) {
  const prog = getInstrumentProgress(instrumentId);
  if (!prog.plan || prog.plan.completed) return;
  prog.plan.completed = true;
  const bonus = 20;
  prog.xp += bonus;
  const m = getMotivation();
  m.plansCompleted = (m.plansCompleted || 0) + 1;
  saveMotivation();
  saveProgress();
  evaluateBadges({ toast: true });
  showToast('\u{1F389} ' + t('Plan complete!') + ' +' + bonus + ' XP');
}

// ── SPRINT PERSONAL BESTS ──────────────────────────────────────────────────
// Personal best for a sprint mode is stored per instrument.
function getSprintBest(instrumentId, mode) {
  const prog = getInstrumentProgress(instrumentId);
  return (prog.sprints && prog.sprints[mode]) || 0;
}

// Saves a new best if `score` beats it. Returns true when a record was set.
function setSprintBest(instrumentId, mode, score) {
  const prog = getInstrumentProgress(instrumentId);
  if (!prog.sprints) prog.sprints = {};
  if (score > (prog.sprints[mode] || 0)) {
    prog.sprints[mode] = score;
    saveProgress();
    return true;
  }
  return false;
}

// ── QUIZ TYPES ────────────────────────────────────────────────────────────
const QUIZ_TYPES = {
  FINGERING_TO_NOTE: 'fingering-to-note',   // See fingering, pick note name
  NOTE_TO_FINGERING: 'note-to-fingering',   // See note name, pick fingering
  STAFF_TO_NOTE: 'staff-to-note',           // See note on staff, pick note name
  NOTE_TO_STAFF: 'note-to-staff',           // See note name, pick staff position
};

// ── MASTERY LEVELS ────────────────────────────────────────────────────────
function getMasteryLevel(correctCount) {
  if (correctCount >= 6) return 'mastered';
  if (correctCount >= 3) return 'practiced';
  if (correctCount >= 1) return 'learning';
  return 'new';
}

function getMasteryColor(level) {
  return { new: 'var(--mastery-new)', learning: 'var(--mastery-learning)', practiced: 'var(--mastery-practiced)', mastered: 'var(--mastery-mastered)' }[level] || 'var(--mastery-new)';
}

function getMasteryLabel(level) {
  return t({ new: 'New', learning: 'Learning', practiced: 'Practiced', mastered: 'Mastered' }[level] || 'New');
}

// ── PROGRESS PERSISTENCE ───────────────────────────────────────────────────
function loadProgress() {
  try {
    const raw = LS.getItem(STORAGE_KEY);
    APP.progress = raw ? JSON.parse(raw) : {};
  } catch (e) {
    APP.progress = {};
  }
}

function saveProgress() {
  try {
    LS.setItem(STORAGE_KEY, JSON.stringify(APP.progress));
  } catch (e) { /* storage unavailable — fail silently */ }
}

function getInstrumentProgress(instrumentId) {
  if (!APP.progress[instrumentId]) {
    APP.progress[instrumentId] = { completed: {}, xp: 0, mastery: {} };
  }
  if (!APP.progress[instrumentId].mastery) {
    APP.progress[instrumentId].mastery = {};
  }
  if (!APP.progress[instrumentId].sprints) {
    APP.progress[instrumentId].sprints = {};
  }
  return APP.progress[instrumentId];
}

function getNoteMastery(instrumentId, noteId) {
  const prog = getInstrumentProgress(instrumentId);
  return prog.mastery[noteId] || 0;
}

function addNoteMastery(instrumentId, noteId, amount = 1) {
  const prog = getInstrumentProgress(instrumentId);
  prog.mastery[noteId] = (prog.mastery[noteId] || 0) + amount;
  saveProgress();
}

function getLearnedNotes(instrumentId) {
  const inst = getInstrument(instrumentId);
  const prog = getInstrumentProgress(instrumentId);
  return inst.lessons.filter(l => prog.completed[l.id] && !isReviewLesson(l) && !isSongLesson(l));
}

function getNewestNote(instrumentId) {
  const learned = getLearnedNotes(instrumentId);
  return learned.length > 0 ? learned[learned.length - 1] : null;
}

function isReviewLesson(lesson) {
  return lesson && lesson.type === 'review';
}

function isSongLesson(lesson) {
  return lesson && lesson.type === 'song';
}

// ── SONG LIBRARY HELPERS ─────────────────────────────────────────────────
// A song is "library-only" when it lives in the catalog but not on the
// lesson path (so it doesn't clutter the progression).
function isLibrarySong(lesson) {
  return isSongLesson(lesson) && !!lesson.libraryOnly;
}

function songDistinctNotes(song) {
  return new Set(song && song.noteIds ? song.noteIds : []).size;
}

function getInstrumentSongs(inst) {
  if (!inst) return [];
  return inst.lessons
    .map((lesson, index) => ({ lesson, index }))
    .filter(({ lesson }) => isSongLesson(lesson))
    .sort((a, b) => songDistinctNotes(a.lesson) - songDistinctNotes(b.lesson) ||
      (a.lesson.noteName || '').localeCompare(b.lesson.noteName || ''));
}

function isSongPlayable(song, prog) {
  if (!song || !song.prerequisiteIds) return true;
  return song.prerequisiteIds.every(id => !!(prog && prog.completed && prog.completed[id]));
}

function getMissingPrereqNames(song, prog, instrumentId) {
  if (!song || !song.prerequisiteIds) return [];
  const missing = song.prerequisiteIds.filter(id => !(prog && prog.completed && prog.completed[id]));
  const names = [];
  missing.forEach(id => {
    const l = findLessonById(instrumentId, id);
    if (l && names.indexOf(l.noteName) === -1) names.push(l.noteName);
  });
  return names;
}

// Returns up to 2 playable, uncompleted songs, boosting those that use the
// just-completed note/lesson so the recommendation feels "newly unlocked".
function getRecommendedSongs(inst, prog, justCompletedId) {
  if (!inst || !prog) return [];
  const candidates = getInstrumentSongs(inst)
    .filter(({ lesson }) => lesson.id !== justCompletedId)
    .filter(({ lesson }) => isSongPlayable(lesson, prog) && !prog.completed[lesson.id]);
  const boosted = justCompletedId
    ? candidates.filter(({ lesson }) => lesson.prerequisiteIds && lesson.prerequisiteIds.indexOf(justCompletedId) !== -1)
    : [];
  const rest = justCompletedId
    ? candidates.filter(({ lesson }) => !(lesson.prerequisiteIds && lesson.prerequisiteIds.indexOf(justCompletedId) !== -1))
    : candidates;
  return boosted.concat(rest).slice(0, 2);
}

function isLessonUnlocked(instrumentId, index) {
  const instrument = CURRICULUM[instrumentId];
  const lesson = instrument.lessons[index];
  if (!lesson) return false;
  if (isReviewLesson(lesson)) {
    const prog = getInstrumentProgress(instrumentId);
    return lesson.reviewLessonIds.every(id => !!prog.completed[id]);
  }
  if (isSongLesson(lesson) && lesson.prerequisiteIds) {
    const prog = getInstrumentProgress(instrumentId);
    return lesson.prerequisiteIds.every(id => !!prog.completed[id]);
  }
  if (index === 0) return true;
  const prevId = instrument.lessons[index - 1].id;
  const prog = getInstrumentProgress(instrumentId);
  return !!prog.completed[prevId];
}

// ── HELPERS ─────────────────────────────────────────────────────────────
function getInstrument(id) { return CURRICULUM[id]; }
function getLesson(instrumentId, index) {
  if (APP.importedSong) return APP.importedSong;
  return CURRICULUM[instrumentId].lessons[index];
}
function matchNoteToLesson(instrumentId, noteName, octave) {
  const inst = getInstrument(instrumentId);
  const searchName = noteName.replace(/♭/g, 'b').replace(/♯/g, '#');
  // Strip any "Low "/ "High " qualifier from lesson names (added for
  // duplicate note names across octaves) before comparing.
  const stripQualifier = n => n.replace(/^(Low|High)\s+/i, '');
  const lesson = inst.lessons.find(l => {
    if (l.type) return false;
    const lName = stripQualifier(l.noteName.replace(/♭/g, 'b').replace(/♯/g, '#'));
    return lName === searchName && l.octave === octave;
  });
  return lesson ? lesson.id : null;
}
function findLessonById(instrumentId, id) {
  return CURRICULUM[instrumentId].lessons.find(l => l.id === id);
}

function getResolvedSongNote(instrumentId, lesson) {
  if (!isSongLesson(lesson)) return null;
  const noteId = lesson.noteIds[APP.songNoteIndex];
  return findLessonById(instrumentId, noteId);
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.remove('show'), 1800);
}

function showTranslationEditor() {
  const lang = getLang();
  if (lang === 'en') {
    showToast(t('Switch to PT or FR first.'));
    return;
  }
  const overrides = getUserOverrides(lang);
  const overlay = document.createElement('div');
  overlay.className = 'name-overlay';
  overlay.innerHTML = `
    <div class="name-modal" style="max-width:600px;width:90%;max-height:80vh;overflow:auto;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <h3 style="margin:0">${t('Edit translations')} (${lang.toUpperCase()})</h3>
        <button class="btn-icon" aria-label="${t('Close')}" data-action="close-translation-editor" style="background:none;border:none;cursor:pointer;font-size:24px;">✕</button>
      </div>
      <p style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">${t('One translation per line: English = Translated. Leave empty to use default.')}</p>
      <textarea id="translation-editor-textarea" style="width:100%;min-height:300px;font-family:monospace;font-size:12px;padding:8px;border:1px solid var(--border);border-radius:8px;background:var(--bg-surface);color:var(--text-primary);" placeholder="English = Translated"></textarea>
      <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end;">
        <button class="btn btn-secondary" data-action="clear-translations">${t('Reset')}</button>
        <button class="btn btn-primary" data-action="save-translations">${t('Save')}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const textarea = overlay.querySelector('#translation-editor-textarea');
  // Build lines from TRANSLATIONS[lang] + overrides
  const dict = TRANSLATIONS[lang] || {};
  const allKeys = Object.keys(dict).sort();
  const lines = allKeys.map(key => {
    const val = Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : dict[key];
    return key + ' = ' + val;
  });
  textarea.value = lines.join('\\n');

  overlay.querySelector('[data-action="close-translation-editor"]').addEventListener('click', () => overlay.remove());
  overlay.querySelector('[data-action="save-translations"]').addEventListener('click', () => {
    const text = textarea.value;
    const newOverrides = {};
    text.split('\\n').forEach(line => {
      const idx = line.indexOf(' = ');
      if (idx > 0) {
        const key = line.substring(0, idx).trim();
        const val = line.substring(idx + 3).trim();
        if (key && val && val !== dict[key]) {
          newOverrides[key] = val;
        }
      }
    });
    // Save overrides
    try {
      localStorage.setItem(OVERRIDE_STORAGE_KEY + '_' + lang, JSON.stringify(newOverrides));
    } catch (e) {}
    overlay.remove();
    showToast(t('Translations saved!'));
    render();
  });
  overlay.querySelector('[data-action="clear-translations"]').addEventListener('click', () => {
    if (confirm(t('Clear all custom translations for this language?'))) {
      clearUserOverrides(lang);
      overlay.remove();
      showToast(t('Translations reset.'));
      render();
    }
  });
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function centsLabel(cents) {
  const r = Math.round(cents);
  if (Math.abs(r) <= 3) return 'in tune';
  return (r > 0 ? '+' : '') + r + ' cents ' + (r > 0 ? 'sharp' : 'flat');
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ── RENDER: SELECT SCREEN ──────────────────────────────────────────────────
function renderTunerPanel() {
  const noteLessons = APP.instrumentId ? getNoteLessons(APP.instrumentId) : [];
  const tuner = APP.tuner;
  const listening = !!(tuner && tuner.running);
  const detected = tuner && tuner.freq > 0 ? freqToNoteInfo(tuner.freq, noteLessons) : null;
  let noteName = '—';
  let cents = listening ? t('Listening…') : t('Press Tune');
  let offset = 50;
  if (detected) {
    noteName = detected.note.noteName;
    cents = centsLabel(detected.cents);
    offset = Math.max(0, Math.min(100, 50 + (detected.cents / 50) * 50));
  }
  return `
    <div class="tool-tuner">
      <div class="tuner-note" id="tuner-note">${escapeHtml(noteName)}</div>
      <div class="tuner-cents" id="tuner-cents">${escapeHtml(cents)}</div>
      <div class="tuner-meter">
        <div class="tuner-needle" id="tuner-needle" style="left:${offset}%"></div>
        <div class="tuner-center"></div>
      </div>
      <button class="btn btn-primary btn-wide" data-action="tuner-toggle" style="margin-top:12px">${listening ? t('■ Stop') : t('▶ Tune')}</button>
    </div>`;
}

function getNoteLessons(instrumentId) {
  const inst = getInstrument(instrumentId);
  return (inst.lessons || []).filter(l => !isSongLesson(l) && !isReviewLesson(l));
}

function getInstrumentReport(instrumentId) {
  const inst = getInstrument(instrumentId);
  const prog = getInstrumentProgress(instrumentId);
  const noteLessons = getNoteLessons(instrumentId);
  const songLessons = inst.lessons.filter(isSongLesson);
  const learned = getLearnedNotes(instrumentId);
  const mastery = { new: 0, learning: 0, practiced: 0, mastered: 0 };
  learned.forEach(l => { mastery[getMasteryLevel(getNoteMastery(instrumentId, l.id))]++; });
  const weak = getWeakestNotes(instrumentId, 3)
    .filter(w => w.attempts > 0)
    .map(w => ({ name: t(w.lesson.noteName), accuracy: Math.round((w.accuracy || 0) * 100) }));
  return {
    id: instrumentId,
    name: t(inst.name),
    shortName: inst.shortName,
    xp: prog.xp || 0,
    notesLearned: learned.length,
    notesTotal: noteLessons.length,
    songsCompleted: songLessons.filter(s => prog.completed[s.id]).length,
    songsTotal: songLessons.length,
    mastery,
    weak,
  };
}

function renderStudentCard(name) {
  const xp = getTotalXp();
  const level = getLevel(xp);
  const avatar = getAvatar(level);
  const streak = getCurrentStreak();
  const minutes = Math.floor(getTotalPracticeSeconds() / 60);
  const pct = xp % 100;
  const streakHtml = streak > 0
    ? `<span class="student-stat student-stat-streak">\u{1F525} ${tFill('{n}-day streak', { n: streak })}</span>`
    : `<span class="student-stat">${t('Practice today to start a streak!')}</span>`;
  return `
    <div class="student-card">
      <div class="student-avatar">${avatar}</div>
      <div class="student-details">
        <div class="student-name-row">
          <span class="student-name">${escapeHtml(name)}</span>
          <span class="student-level">${t('Lv')} ${level}</span>
        </div>
        <div class="student-stats">
          ${streakHtml}
          <span class="student-stat">\u{23F1} ${minutes} min</span>
          <span class="student-stat">\u{2B50} ${xp} XP</span>
        </div>
        <div class="level-bar-track"><div class="level-bar-fill" style="width:${pct}%"></div></div>
      </div>
    </div>`;
}

function renderBadgeShelf() {
  const earned = BADGES.filter(b => hasBadge(b.id)).length;
  const items = BADGES.map(b => {
    const got = hasBadge(b.id);
    return `
      <div class="badge ${got ? 'badge-earned' : 'badge-locked'}" title="${escapeHtml(t(b.name))}: ${escapeHtml(t(b.desc))}">
        <div class="badge-icon">${got ? b.icon : '\u{1F512}'}</div>
        <div class="badge-name">${escapeHtml(t(b.name))}</div>
      </div>`;
  }).join('');
  return `
    <div class="badges-shelf">
      <div class="badges-shelf-title">${t('Badges')} · ${earned}/${BADGES.length}</div>
      <div class="badges-grid">${items}</div>
    </div>`;
}

function renderInstrumentGrid() {
  const cards = INSTRUMENT_ORDER.map(id => {
    const inst = CURRICULUM[id];
    const icon = Graphics.instrumentIconSVG(id, 56);
    const cls = inst.available ? 'instrument-card' : 'instrument-card coming-soon';
    const badge = inst.available ? '' : `<div class="card-badge">${t('Soon')}</div>`;
    return `
      <div class="${cls}" data-action="select-instrument" data-id="${id}" style="color:${inst.accentColor}">
        ${badge}
        <div class="card-icon">${icon}</div>
        <div class="card-name" style="color: var(--text-primary)">${t(inst.shortName)}</div>
      </div>`;
  }).join('');
  return `<div class="instrument-grid">${cards}</div>`;
}

// A single, prominent card for the instrument the student is working in, so the
// home screen stays focused instead of showing every instrument all the time.
function renderFocusCard(inst) {
  const ir = getInstrumentReport(inst.id);
  const progress = ir.xp > 0
    ? `${ir.notesLearned}/${ir.notesTotal} ${t('notes')} · ${ir.songsCompleted}/${ir.songsTotal} ${t('songs')}`
    : t('Ready for your first lesson');
  return `
    <div class="focus-instrument">
      <div class="focus-card" data-action="select-instrument" data-id="${inst.id}" style="color:${inst.accentColor}">
        <div class="focus-icon">${Graphics.instrumentIconSVG(inst.id, 64)}</div>
        <div class="focus-info">
          <div class="focus-name">${escapeHtml(t(inst.name))}</div>
          <div class="focus-progress">${progress}</div>
        </div>
        <div class="focus-go">${t('Continue')} \u2192</div>
      </div>
      <button class="switch-instrument" data-action="switch-instrument">${t('Switch instrument')}</button>
    </div>`;
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return Promise.resolve(true);
  } catch (e) {
    return Promise.resolve(false);
  }
}

// ── RENDER: PRACTICE (SPRINTS) ─────────────────────────────────────────────
// A compact read-out of the notes a student gets wrong most often. Drills
// already favour these notes, so the panel explains why the questions repeat.
function renderWeakSpots(instrumentId) {
  const now = Date.now();
  const attempted = getLearnedNotes(instrumentId)
    .map(l => ({ lesson: l, ...getNoteAccuracy(instrumentId, l.id) }))
    .filter(w => w.attempts > 0)
    .map(w => ({ ...w, weakness: noteWeakness(instrumentId, w.lesson.id, now) }))
    .sort((a, b) => b.weakness - a.weakness)
    .slice(0, 3);
  if (!attempted.length) return '';
  const rows = attempted.map(w => {
    const pct = Math.round((w.accuracy || 0) * 100);
    return `
      <div class="weak-row">
        <div class="weak-name">${escapeHtml(t(w.lesson.noteName))}</div>
        <div class="weak-bar"><div class="weak-bar-fill" style="width:${pct}%"></div></div>
        <div class="weak-pct">${pct}%</div>
      </div>`;
  }).join('');
  return `
    <div class="weak-card">
      <div class="weak-title">${t('Focus areas')}</div>
      <div class="weak-sub">${t('Your drills will favour the notes you miss most.')}</div>
      ${rows}
    </div>`;
}

function renderPracticeTools() {
  return `
    <div class="tools-grid">
      <button class="tool-card" data-action="tools-tab" data-tab="metronome">
        <div class="tool-icon">\u{1F3B5}</div>
        <div class="tool-name">${t('Metronome / Tuner')}</div>
        <div class="tool-sub">${t('Open the floating metronome and tuner.')}</div>
      </button>
      <button class="tool-card" data-action="tools-tab" data-tab="tuner">
        <div class="tool-icon">\u{1F3A4}</div>
        <div class="tool-name">${t('Tuner')}</div>
        <div class="tool-sub">${t('Check your pitch against the floating tuner.')}</div>
      </button>
      <button class="tool-card" data-action="open-lookup">
        <div class="tool-icon">\u{1F3BC}</div>
        <div class="tool-name">${t('Fingering chart')}</div>
        <div class="tool-sub">${t("Look up any note's fingering and sound.")}</div>
      </button>
    </div>`;
}

function renderPracticeScreen() {
  const inst = getInstrument(APP.instrumentId);
  if (APP.sprint) return renderSprintView(inst);

  const learned = getLearnedNotes(APP.instrumentId);
  const ready = learned.length >= 2;
  const modes = [
    { mode: SPRINT_MODES.SIGHT, title: t('Sight-reading'), sub: t('See a note on the staff, name it fast.') },
    { mode: SPRINT_MODES.FINGER, title: t('Finger gym'), sub: t('See a note name, match its fingering fast.') },
  ];
  const cards = modes.map(m => {
    const best = getSprintBest(APP.instrumentId, m.mode);
    return `
      <button class="sprint-card" data-action="start-sprint" data-mode="${m.mode}" ${ready ? '' : 'disabled'}>
        <div class="sprint-card-title">${m.title}</div>
        <div class="sprint-card-sub">${m.sub}</div>
        <div class="sprint-card-best">${best ? `${t('Best:')} ${best}` : t('No score yet')}</div>
      </button>`;
  }).join('');

  return `
    <div class="screen active practice-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="close-practice">\u2190</button>
        <div class="header-title">${t('Practice')} \u00b7 ${t(inst.shortName)}</div>
      </div>
      <div class="lesson-body">
        <div class="practice-intro">${ready
          ? `${SPRINT_SECONDS} ${t('seconds')}. ${t('How many can you get?')}`
          : t('Finish a couple of lessons to unlock the timed drills.')}</div>
        <div class="sprint-cards">${cards}</div>
        ${renderWeakSpots(APP.instrumentId)}
        ${renderPracticeTools()}
      </div>
    </div>`;
}

function renderSprintView(inst) {
  const s = APP.sprint;
  if (s.finished) {
    const best = getSprintBest(APP.instrumentId, s.mode);
    const title = s.mode === SPRINT_MODES.SIGHT ? t('Sight-reading') : t('Finger gym');
    return `
      <div class="screen active practice-screen">
        <div class="app-header">
          <button class="header-back" aria-label="${t('Back')}" data-action="exit-sprint">\u2715</button>
          <div class="header-title">${title}</div>
        </div>
        <div class="complete-layout">
          <div class="sprint-result-score">${s.score}</div>
          <div class="complete-sub">${t('correct in')} ${SPRINT_SECONDS} ${t('seconds')}</div>
          ${s.isBest ? `<div class="sprint-best-badge">${t('New best!')}</div>` : `<div class="sprint-result-best">${t('Best:')} ${best}</div>`}
          <div class="complete-xp">+${s.xp} XP</div>
          <div class="gap-lg"></div>
          <button class="btn btn-primary btn-wide" data-action="sprint-again">${t('Play again')}</button>
          <div class="gap-sm"></div>
          <button class="btn btn-secondary btn-wide" data-action="exit-sprint">${t('Done')}</button>
        </div>
      </div>`;
  }

  const q = s.question;
  const promptHtml = q.mode === SPRINT_MODES.SIGHT
    ? `<div class="quiz-prompt-svg">${Graphics.staffSVG({ pos: q.prompt.staffStep, accidental: q.prompt.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 100 })}</div>`
    : `<div class="quiz-prompt-note">${escapeHtml(t(q.prompt.noteName))}</div>`;

  const optionsHtml = q.options.map(opt => {
    let cls = 'quiz-option';
    if (opt.id === q.wrongId) cls += ' selected-wrong';
    let content;
    if (q.mode === SPRINT_MODES.SIGHT) {
      cls += ' text-only';
      content = `<div class="quiz-option-note">${escapeHtml(t(opt.noteName))}</div>`;
    } else {
      content = `<div class="quiz-option-svg">${Graphics.fingeringSVG(inst.fingeringType, opt.fingeringState, inst.accentColor, 72, inst.splitHoles || [], opt.splitHoleState || {})}</div>`;
    }
    return `<div class="${cls}" data-action="sprint-answer" data-id="${opt.id}">${content}</div>`;
  }).join('');

  const remain = Math.max(0, Math.ceil((s.endsAt - Date.now()) / 1000));
  return `
    <div class="screen active practice-screen sprint-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="exit-sprint">\u2715</button>
        <div class="sprint-hud">
          <div class="sprint-timer" id="sprint-timer">${remain}</div>
          <div class="sprint-score">Score <b id="sprint-score">${s.score}</b></div>
        </div>
      </div>
      <div class="lesson-body">
        <div class="lesson-instruction">${q.mode === SPRINT_MODES.SIGHT ? t('Which note is this?') : t('Which fingering plays this note?')}</div>
        <div class="quiz-prompt">${promptHtml}</div>
        <div class="quiz-options sprint-options">${optionsHtml}</div>
      </div>
    </div>`;
}

function startSprintTimer() {
  clearInterval(APP.sprintTimer);
  APP.sprintTimer = setInterval(() => {
    const s = APP.sprint;
    if (!s || s.finished) { clearInterval(APP.sprintTimer); APP.sprintTimer = null; return; }
    const remain = Math.max(0, Math.ceil((s.endsAt - Date.now()) / 1000));
    const el = document.getElementById('sprint-timer');
    if (el) el.textContent = remain;
    if (remain <= 0) finishSprint();
  }, 250);
}

function buildSprintQuestion(instrumentId, mode) {
  const learned = getLearnedNotes(instrumentId);
  const prompt = pickWeightedNote(instrumentId, learned) || learned[0];
  const distractors = shuffle(learned.filter(l => l.id !== prompt.id)).slice(0, 3);
  return {
    mode,
    prompt,
    options: shuffle([prompt, ...distractors]),
    correctId: prompt.id,
    wrongId: null,
  };
}

function startSprint(mode) {
  const learned = getLearnedNotes(APP.instrumentId);
  if (learned.length < 2) { showToast(t('Learn a couple of notes first.')); return; }
  APP.sprint = {
    mode,
    endsAt: Date.now() + SPRINT_SECONDS * 1000,
    score: 0,
    finished: false,
    isBest: false,
    xp: 0,
    question: buildSprintQuestion(APP.instrumentId, mode),
  };
  startSprintTimer();
  render();
}

function finishSprint() {
  clearInterval(APP.sprintTimer);
  APP.sprintTimer = null;
  const s = APP.sprint;
  if (!s || s.finished) return;
  s.finished = true;
  s.isBest = setSprintBest(APP.instrumentId, s.mode, s.score);
  s.xp = s.score * 2;
  if (s.xp > 0) {
    const prog = getInstrumentProgress(APP.instrumentId);
    prog.xp += s.xp;
    saveProgress();
  }
  markPlanItemDone(APP.instrumentId, 'sprint', s.mode);
  evaluateBadges({ toast: true });
  render();
}

// ── RENDER: PRACTICE REPORT ────────────────────────────────────────────────
// A printable, shareable summary of everything the student has done, in the
// style of a music teacher's practice report.
function buildPracticeReport(name, now = new Date()) {
  const instruments = INSTRUMENT_ORDER
    .map(id => getInstrumentReport(id))
    .filter(r => r.notesLearned > 0 || r.songsCompleted > 0 || r.xp > 0);
  const badgeNames = BADGES.filter(b => hasBadge(b.id)).map(b => b.name);
  return {
    student: name || 'Student',
    date: todayKey(now),
    level: getLevel(),
    avatar: getAvatar(),
    xp: getTotalXp(),
    streak: getCurrentStreak(now),
    totalMinutes: Math.round(getTotalPracticeSeconds() / 60),
    notesLearned: instruments.reduce((a, r) => a + r.notesLearned, 0),
    songsCompleted: instruments.reduce((a, r) => a + r.songsCompleted, 0),
    badges: badgeNames,
    badgeTotal: BADGES.length,
    instruments,
  };
}

// Plain-text version for the clipboard / email.
function formatReportText(report) {
  const lines = [];
  lines.push(tFill('Practice report \u2014 {student}', { student: report.student }));
  lines.push(report.date);
  lines.push('');
  lines.push(tFill('Level {level} \u00b7 {xp} XP \u00b7 {streak}-day streak \u00b7 {minutes} min practiced', { level: report.level, xp: report.xp, streak: report.streak, minutes: report.totalMinutes }));
  lines.push(tFill('Badges: {earned}/{total}{suffix}', { earned: report.badges.length, total: report.badgeTotal, suffix: report.badges.length ? ' \u2014 ' + report.badges.map(b => t(b)).join(', ') : '' }));
  lines.push('');
  if (!report.instruments.length) {
    lines.push(t('No practice recorded yet.'));
  } else {
    report.instruments.forEach(r => {
      lines.push(tFill('{name}: {notesLearned}/{notesTotal} notes \u00b7 {songsCompleted}/{songsTotal} songs \u00b7 {xp} XP', { name: r.name, notesLearned: r.notesLearned, notesTotal: r.notesTotal, songsCompleted: r.songsCompleted, songsTotal: r.songsTotal, xp: r.xp }));
      lines.push(tFill('  Mastery: {mastered} mastered, {practiced} practiced, {learning} learning', { mastered: r.mastery.mastered, practiced: r.mastery.practiced, learning: r.mastery.learning }));
      if (r.weak.length) {
        lines.push(tFill('  Focus: {notes}', { notes: r.weak.map(w => w.name + ' (' + w.accuracy + '%)').join(', ') }));
      }
    });
  }
  return lines.join('\n');
}

function renderReportScreen() {
  const report = buildPracticeReport(getStudentName());
  const statChips = `
    <div class="report-stats">
      <div class="report-stat"><b>${report.level}</b><span>${t('Level')}</span></div>
      <div class="report-stat"><b>${report.xp}</b><span>${t('XP')}</span></div>
      <div class="report-stat"><b>${report.streak}</b><span>${t('Day streak')}</span></div>
      <div class="report-stat"><b>${report.totalMinutes}</b><span>${t('Minutes')}</span></div>
    </div>`;

  const cards = report.instruments.map(r => {
    const pct = r.notesTotal ? Math.round((r.notesLearned / r.notesTotal) * 100) : 0;
    const weak = r.weak.length
      ? `<div class="report-focus">${t('Focus:')} ${r.weak.map(w => `${escapeHtml(w.name)} (${w.accuracy}%)`).join(', ')}</div>`
      : '';
    return `
      <div class="report-card">
        <div class="report-card-head">
          <div class="report-card-name">${escapeHtml(r.name)}</div>
          <div class="report-card-xp">${r.xp} XP</div>
        </div>
        <div class="report-bar-track"><div class="report-bar-fill" style="width:${pct}%"></div></div>
        <div class="report-card-line">${tFill('{learned}/{total} notes \u00b7 {done}/{songs} songs', { learned: r.notesLearned, total: r.notesTotal, done: r.songsCompleted, songs: r.songsTotal })}</div>
        <div class="report-mastery">
          <span class="report-mastered">${tFill('{n} mastered', { n: r.mastery.mastered })}</span>
          <span class="report-practiced">${tFill('{n} practiced', { n: r.mastery.practiced })}</span>
          <span class="report-learning">${tFill('{n} learning', { n: r.mastery.learning })}</span>
        </div>
        ${weak}
      </div>`;
  }).join('') || '<div class="report-empty">' + t('No practice recorded yet — play a lesson to start the report.') + '</div>';

  const badges = report.badges.length
    ? report.badges.map(b => `<span class="report-badge">${escapeHtml(b)}</span>`).join('')
    : '<span class="report-badge-empty">' + t('No badges yet') + '</span>';

  return `
    <div class="screen active report-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="close-report">\u2190</button>
        <div class="header-title">${t('Practice report')}</div>
      </div>
      <div class="lesson-body">
        <div class="report-hero">
          <div class="report-avatar">${report.avatar}</div>
          <div>
            <div class="report-name">${escapeHtml(report.student)}</div>
            <div class="report-date">${report.date}</div>
          </div>
        </div>
        ${statChips}
        <div class="report-section-label">${t('Instruments')}</div>
        ${cards}
        <div class="report-section-label">${t('Badges')} \u00b7 ${report.badges.length}/${report.badgeTotal}</div>
        <div class="report-badges">${badges}</div>
        <div class="report-actions">
          <button class="btn btn-primary" data-action="copy-report">${t('Copy summary')}</button>
          <button class="btn btn-secondary" data-action="print-report">Print</button>
        </div>
      </div>
    </div>`;
}

function renderSongLibraryScreen(inst) {
  if (!inst) {
    return `
      <div class="screen active song-lib-screen">
        <div class="app-header">
          <button class="header-back" aria-label="${t('Back')}" data-action="go-select">\u2190</button>
          <div class="header-title">${t('Song Library')}</div>
        </div>
        <div class="lesson-body">
          <div class="song-lib-empty">${t('No songs yet.')}</div>
        </div>
      </div>`;
  }
  const prog = getInstrumentProgress(APP.instrumentId);
  const songs = getInstrumentSongs(inst);
  const cards = songs.map(({ lesson, index }) => {
    const playable = isSongPlayable(lesson, prog);
    const completed = !!prog.completed[lesson.id];
    const stars = completed ? (prog.completed[lesson.id].stars || 0) : 0;
    const distinct = songDistinctNotes(lesson);
    const noteSet = [...new Set(lesson.noteIds || [])].map(id => {
      const l = findLessonById(APP.instrumentId, id);
      return l ? t(l.noteName) : id;
    }).join(', ');
    const missing = getMissingPrereqNames(lesson, prog, APP.instrumentId);
    const lockText = missing.length ? tFill('Learn {notes} to unlock', { notes: missing.join(', ') }) : '';
    return `
      <div class="song-lib-card ${playable ? '' : 'locked'} ${completed ? 'done' : ''}">
        <div class="song-lib-head">
          <div class="song-lib-title">${escapeHtml(t(lesson.noteName))}</div>
          <div class="song-lib-level">${distinct} ${t('notes')}</div>
        </div>
        <div class="song-lib-notes">${escapeHtml(noteSet)}</div>
        ${completed ? `<div class="song-lib-stars">${'\u2605'.repeat(stars)}${'\u2606'.repeat(3 - stars)}</div>` : ''}
        ${!playable ? `<div class="song-lib-lock">\u{1F512} ${escapeHtml(lockText)}</div>` : ''}
        <div class="song-lib-actions">
          <button class="btn ${playable ? 'btn-primary' : 'btn-secondary'}" data-action="${playable ? 'open-lesson' : 'locked-song'}" data-index="${index}" style="padding:6px 14px;font-size:13px">${playable ? t('Play') : t('Locked')}</button>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="screen active song-lib-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="close-song-library">\u2190</button>
        <div class="header-title">${t('Song Library')}</div>
      </div>
      <div class="lesson-body">
        <div class="song-lib-intro">${t('Pick any song you can play. Songs unlock as you learn new notes.')}</div>
        <div class="song-lib-list">${cards || '<div class="song-lib-empty">' + t('No songs yet.') + '</div>'}</div>
      </div>
    </div>`;
}

function renderSelectScreen() {
  const savedId = getSavedInstrument();
  const savedInst = savedId && CURRICULUM[savedId] && CURRICULUM[savedId].available
    ? CURRICULUM[savedId]
    : null;
  const picking = APP.pickingInstrument || !savedInst;

  const studentName = getStudentName();
  const motivationHtml = studentName ? renderStudentCard(studentName) : '';
  const badgesHtml = studentName ? renderBadgeShelf() : '';
  const supportHtml = `<a class="support-card" href="https://ko-fi.com/preludio" target="_blank" rel="noopener noreferrer"><span class="support-card-icon" aria-hidden="true">☕</span><span class="support-card-copy"><strong>${t('Support Preludio (optional)')}</strong><small>${t('Free to use. Tips are voluntary and grant no extra rights.')}</small></span><span class="support-card-arrow" aria-hidden="true">›</span></a>`;
  const reportHtml = studentName
    ? `<button class="btn btn-secondary report-open" data-action="open-report">\u{1F4CB} ${t('Progress report')}</button>`
    : '';

  const songsHtml = (!picking && savedInst)
    ? `<button class="btn btn-secondary report-open" data-action="open-song-library">\u{1F3B5} ${t('Songs')}</button>`
    : '';

  let headline;
  let sub;
  let instrumentArea;
  if (picking) {
    headline = t('First notes, first wins.');
    sub = t('Pick a recorder to start your very first lessons — fingerings, notes, and your first sounds.');
    instrumentArea = `
      ${savedInst ? `<button class="picker-back" data-action="cancel-instrument-pick">\u2190 ${t('Back to')} ${t(savedInst.shortName)}</button>` : ''}
      ${renderInstrumentGrid()}`;
  } else {
    headline = studentName ? tFill('Ready, {name}?', { name: escapeHtml(studentName) }) : t('Ready to play?');
    sub = `${t("You're set up on")} ${t(savedInst.shortName)}. ${t('Pick up where you left off.')}`;
    instrumentArea = renderFocusCard(savedInst);
  }

  return `
    <div class="screen active select-screen">
      <div class="select-hero">
        <div class="wordmark">
          <img class="wordmark-logo-full" src="${logoSrc()}" alt="Preludio Recorder" />
        </div>
        <div class="select-headline">${headline}</div>
        <div class="select-sub">${sub}</div>
      </div>
      <div class="select-hero-settings">
        <button class="theme-toggle" data-action="toggle-language" title="${t('Language')}">${getLang() === 'pt' ? 'PT' : getLang() === 'fr' ? 'FR' : 'EN'}</button>
        <button class="theme-toggle" data-action="toggle-theme" title="${t('Switch to ' + (getTheme() === 'light' ? 'dark' : 'light') + ' theme')}">${getTheme() === 'light' ? '\u{1F319}' : '\u2600\uFE0F'}</button>
        <button class="theme-toggle settings-gear" data-action="open-settings" title="${t('Settings')}">\u{2699}\u{FE0F}</button>
      </div>
      ${motivationHtml}
      ${reportHtml}
      ${supportHtml}
      ${songsHtml}
      ${instrumentArea}
      ${badgesHtml}
      <div class="version-badge" data-action="show-analytics" style="cursor:pointer">v${VERSION}</div>
    </div>`;
}

// ── RENDER: SETTINGS SCREEN ────────────────────────────────────────────────
function renderSettingsScreen() {
  const name = getStudentName();
  return `
    <div class="screen active settings-screen">
      <div class="settings-header">
        <button class="btn-icon" aria-label="${t('Close')}" data-action="close-settings" style="background:none;border:none;cursor:pointer;font-size:24px;">←</button>
        <h2>${t('Settings')}</h2>
      </div>
      <div class="settings-body">
        <div class="settings-section">
          <label class="settings-label">${t('Language')}</label>
          <div class="settings-row" style="flex-wrap:wrap;gap:8px">
            <button class="btn btn-secondary" data-action="set-lang" data-lang="en">${t('English (Canada)')}</button>
            <button class="btn btn-secondary" data-action="set-lang" data-lang="pt">${t('Português (Brasil)')}</button>
            <button class="btn btn-secondary" data-action="set-lang" data-lang="fr">${t('Français (Canada)')}</button>
          </div>
        </div>
        <div class="settings-section">
          <label class="settings-label">${t('Student name')}</label>
          <div class="settings-row">
            <input type="text" id="settings-name-input" class="settings-input" value="${escapeHtml(name)}" maxlength="50" autocomplete="off" />
            <button class="btn btn-primary" data-action="save-settings-name">${t('Save')}</button>
          </div>
        </div>
        <div class="settings-section">
          <label class="settings-label">${t('Reset progress')}</label>
          <p class="settings-desc">${t('Clear all lesson progress and XP for all instruments. This cannot be undone.')}</p>
          <button class="btn btn-danger" data-action="reset-progress">${t('Reset all progress')}</button>
        </div>
        <div class="settings-section">
          <label class="settings-label">${t('Edit translations')}</label>
          <p class="settings-desc">${t('Override translated words for the current language.')}</p>
          <button class="btn btn-secondary" data-action="edit-translations">${t('Edit translations')}</button>
        </div>
      </div>
    </div>`;
}

// ── RENDER: ANALYTICS SCREEN ────────────────────────────────────────────────
function renderAnalyticsScreen() {
  const events = getAnalyticsEvents();
  const totalXp = events.reduce((s, e) => s + (e.xpGained || 0), 0);
  const lessonCount = events.length;
  const streak = { count: getCurrentStreak() };

  const byInstrument = {};
  events.forEach(e => {
    const inst = e.instrumentId || 'unknown';
    if (!byInstrument[inst]) byInstrument[inst] = { lessons: 0, xp: 0 };
    byInstrument[inst].lessons++;
    byInstrument[inst].xp += e.xpGained || 0;
  });

  const instrumentRows = Object.entries(byInstrument).map(([id, data]) => {
    const name = t(CURRICULUM[id]?.shortName || id);
    return `<div class="stat-row"><span class="stat-label">${escapeHtml(name)}</span><span class="stat-value">${data.lessons} ${t('lessons')} · ${data.xp} XP</span></div>`;
  }).join('');

  const recentEvents = events.slice(-20).reverse().map(e => {
    const date = new Date(e.timestamp);
    const timeStr = date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const typeLabel = { lesson: t('Lesson'), review: t('Review'), song: t('Song') }[e.type] || e.type;
    const inst = t(CURRICULUM[e.instrumentId]?.shortName || e.instrumentId || '');
    return `<div class="event-row"><span class="event-type">${typeLabel}</span><span class="event-lesson">${e.lessonId || ''}</span><span class="event-xp">+${e.xpGained || 0} XP</span><span class="event-date">${timeStr}</span></div>`;
  }).join('') || `<div class="stat-row" style="color:var(--text-muted)">${t('No activity yet — complete a lesson!')}</div>`;

  const starCount = events.filter(e => e.stars === 3).length;
  const pct = lessonCount ? Math.round((starCount / lessonCount) * 100) : 0;

  return `
    <div class="screen active analytics-screen">
      <div class="analytics-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="close-analytics">←</button>
        <h2>${t('Your Stats')}</h2>
      </div>
      <div class="analytics-body">
        <div class="analytics-cards">
          <div class="analytics-card"><span class="card-stat">${totalXp}</span><span class="card-label">${t('Total XP')}</span></div>
          <div class="analytics-card"><span class="card-stat">${lessonCount}</span><span class="card-label">${t('Lessons done')}</span></div>
          <div class="analytics-card"><span class="card-stat">${streak.count}</span><span class="card-label">${t('Day streak')}</span></div>
          <div class="analytics-card"><span class="card-stat">${pct}%</span><span class="card-label">${t('3-star rate')}</span></div>
        </div>
        <div class="analytics-section">
          <div class="analytics-section-title">${t('Per instrument')}</div>
          <div class="stats-list">${instrumentRows}</div>
        </div>
        <div class="analytics-section">
          <div class="analytics-section-title">${t('Recent activity')}</div>
          <div class="events-list">${recentEvents}</div>
          <button class="btn btn-danger" data-action="clear-analytics" style="margin-top:16px">${t('Clear analytics data')}</button>
        </div>
      </div>
    </div>`;
}

// ── RENDER: REFERENCE OVERLAY ──────────────────────────────────────────────
function renderReferenceOverlay() {
  const inst = getInstrument(APP.instrumentId);
  const lesson = getLesson(APP.instrumentId, APP.referenceLessonIndex);
  if (!lesson) return '';
  const fingeringSvg = Graphics.fingeringSVG(inst.fingeringType, lesson.fingeringState, inst.accentColor, 120, inst.splitHoles || [], lesson.splitHoleState || {});
  const staffSvg = Graphics.staffSVG({ pos: lesson.staffStep, accidental: lesson.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 120 });
  return `
    <div class="screen active reference-overlay" id="reference-overlay">
      <div class="reference-content" role="dialog" aria-modal="true" aria-label="${t('View reference')}">
        <div class="reference-header">
          <span class="reference-note-name">${escapeHtml(t(lesson.noteName))}</span>
          <button class="btn-icon" aria-label="${t('Close')}" data-action="close-reference" style="background:none;border:none;cursor:pointer;font-size:24px;">✕</button>
        </div>
        <div class="reference-diagrams">
          <div class="reference-diagram">
            <div class="reference-diagram-label">${t('Fingering')}</div>
            <div class="reference-diagram-svg">${fingeringSvg}</div>
          </div>
          <div class="reference-diagram">
            <div class="reference-diagram-label">${t('On the staff')}</div>
            <div class="reference-diagram-svg">${staffSvg}</div>
          </div>
        </div>
        <div class="reference-description">${escapeHtml(t(lesson.description))}</div>
        <div class="reference-prompt">${escapeHtml(t(lesson.prompt))}</div>
      </div>
    </div>`;
}

// ── INSTRUMENT READY CHAPTERS ───────────────────────────────────────────
var READY_UI = {"careTitle":["Instrument care","Cuidados com o instrumento","Entretien de l'instrument"],"readyLabel":["Get ready","Preparar","Préparer"],"readyCardTitle":["Get your instrument ready","Prepare seu instrumento","Préparez votre instrument"],"readyCardSub":["Assembly and simple care, before your first sound.","Montagem e cuidados simples, antes do primeiro som.","Montage et entretien simple, avant le premier son."],"readyDone":["Done","Concluído","Terminé"],"imReady":["I'm ready","Estou pronto","Je suis prêt"],"replay":["Replay","Repetir","Recommencer"],"xpAward":["Nice work! +10 XP","Bom trabalho! +10 XP","Bravo ! +10 XP"],"back":["Back","Voltar","Retour"]};
var READY_CHAPTERS = {"ukulele":{"title":["Get your ukulele ready","Prepare seu ukulele","Préparez votre ukulélé"],"steps":[["Check it over","Look at the body, neck and strings. Nothing should be loose, sharp or buzzing.","Verifique tudo","Olhe o corpo, o braço e as cordas. Nada deve estar solto, cortante ou com zumbido.","Vérifiez l'instrument","Regardez le corps, le manche et les cordes. Rien ne doit être lâche, tranchant ou bourdonner."],["Tune G–C–E–A","Use a tuner and bring each string up slowly to pitch.","Afine G–C–E–A","Use um afinador e leve cada corda ao tom devagar.","Accordez G–C–E–A","Utilisez un accordeur et montez chaque corde jusqu'à la hauteur voulue."],["Hold it gently","Rest the body against you, neck pointing away, and strum with a thumb or soft pick.","Segure com leveza","Apoie o corpo em você, com o braço apontando para fora, e rasgue com o polegar ou uma palheta macia.","Tenez-le doucement","Appuyez le corps contre vous, le manche pointé vers l'extérieur, et grattez avec le pouce ou un médiator souple."],["Wipe it down","After playing, wipe the strings and body with a soft dry cloth.","Limpe depois de tocar","Depois de tocar, limpe as cordas e o corpo com um pano macio e seco.","Essuyez après le jeu","Après avoir joué, essuyez les cordes et le corps avec un chiffon doux et sec."],["Store it well","Keep it in its case, away from heat and damp. For long storage, loosen the strings a little.","Guarde bem","Guarde na capa, longe de calor e umidade. Para guardar por muito tempo, afrouxe um pouco as cordas.","Rangez-le bien","Gardez-le dans son étui, à l'écart de la chaleur et de l'humidité. Pour un long stockage, détendez un peu les cordes."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"soprano-recorder":{"title":["Recorder","Flauta doce","Flûte à bec"],"steps":[["Check the joints","Plastic joints should slide together smoothly — never force them.","Verifique as juntas","As juntas de plástico devem encaixar sem esforço — nunca force.","Vérifiez les jointures","Les jointures en plastique doivent s'assembler facilement — ne forcez jamais."],["Join head to body","Hold each piece close to your hands, line up the holes, and twist gently.","Una a cabeça ao corpo","Segure cada peça perto das mãos, alinhe os furos e gire com cuidado.","Assemblez la tête et le corps","Tenez chaque pièce près de vos mains, alignez les trous et tournez doucement."],["Fit the foot joint","Align its small hole with the others and press it home gently.","Encaixe a junção do pé","Alinhe o pequeno furo com os outros e pressione com cuidado.","Installez le pied","Alignez son petit trou avec les autres et enfoncez doucement."],["Play warm, not hot","Warm the air with your breath; blow gently and cover holes fully.","Toque com ar quente","Aqueça o ar com a respiração; sopre suavemente e tampe bem os furos.","Jouez avec un air chaud","Réchauffez l'air avec votre souffle; soufflez doucement et bouchez bien les trous."],["Swab and dry","After playing, swab the bore and let the joints dry before storing.","Limpe e seque","Depois de tocar, limpe o interior e deixe as juntas secarem antes de guardar.","Nettoyez et séchez","Après le jeu, nettoyez le tube et laissez sécher les jointures avant de ranger."]],"care":["Plastic recorders need little care: keep them clean and dry.","Flautas doces de plástico exigem poucos cuidados: mantenha-as limpas e secas.","Les flûtes à bec en plastique demandent peu d'entretien : gardez-les propres et sèches."]},"alto-recorder":{"title":["Recorder","Flauta doce","Flûte à bec"],"steps":[["Check the joints","Plastic joints should slide together smoothly — never force them.","Verifique as juntas","As juntas de plástico devem encaixar sem esforço — nunca force.","Vérifiez les jointures","Les jointures en plastique doivent s'assembler facilement — ne forcez jamais."],["Join head to body","Hold each piece close to your hands, line up the holes, and twist gently.","Una a cabeça ao corpo","Segure cada peça perto das mãos, alinhe os furos e gire com cuidado.","Assemblez la tête et le corps","Tenez chaque pièce près de vos mains, alignez les trous et tournez doucement."],["Fit the foot joint","Align its small hole with the others and press it home gently.","Encaixe a junção do pé","Alinhe o pequeno furo com os outros e pressione com cuidado.","Installez le pied","Alignez son petit trou avec les autres et enfoncez doucement."],["Play warm, not hot","Warm the air with your breath; blow gently and cover holes fully.","Toque com ar quente","Aqueça o ar com a respiração; sopre suavemente e tampe bem os furos.","Jouez avec un air chaud","Réchauffez l'air avec votre souffle; soufflez doucement et bouchez bien les trous."],["Swab and dry","After playing, swab the bore and let the joints dry before storing.","Limpe e seque","Depois de tocar, limpe o interior e deixe as juntas secarem antes de guardar.","Nettoyez et séchez","Après le jeu, nettoyez le tube et laissez sécher les jointures avant de ranger."]],"care":["Support the lower joint with your right thumb so its weight does not pull on the joints.","Apoie a junção inferior com o polegar direito para que o peso não puxe as juntas.","Soutenez la jointure inférieure avec votre pouce droit pour que son poids ne tire pas sur les jointures."]},"tenor-recorder":{"title":["Recorder","Flauta doce","Flûte à bec"],"steps":[["Check the joints","Plastic joints should slide together smoothly — never force them.","Verifique as juntas","As juntas de plástico devem encaixar sem esforço — nunca force.","Vérifiez les jointures","Les jointures en plastique doivent s'assembler facilement — ne forcez jamais."],["Join head to body","Hold each piece close to your hands, line up the holes, and twist gently.","Una a cabeça ao corpo","Segure cada peça perto das mãos, alinhe os furos e gire com cuidado.","Assemblez la tête et le corps","Tenez chaque pièce près de vos mains, alignez les trous et tournez doucement."],["Fit the foot joint","Align its small hole with the others and press it home gently.","Encaixe a junção do pé","Alinhe o pequeno furo com os outros e pressione com cuidado.","Installez le pied","Alignez son petit trou avec les autres et enfoncez doucement."],["Play warm, not hot","Warm the air with your breath; blow gently and cover holes fully.","Toque com ar quente","Aqueça o ar com a respiração; sopre suavemente e tampe bem os furos.","Jouez avec un air chaud","Réchauffez l'air avec votre souffle; soufflez doucement et bouchez bien les trous."],["Swab and dry","After playing, swab the bore and let the joints dry before storing.","Limpe e seque","Depois de tocar, limpe o interior e deixe as juntas secarem antes de guardar.","Nettoyez et séchez","Après le jeu, nettoyez le tube et laissez sécher les jointures avant de ranger."]],"care":["Use a neck strap if you have one; never let the instrument hang by the joints alone.","Use uma alça se tiver; nunca deixe o instrumento pendurado só pelas juntas.","Utilisez une sangle si vous en avez une; ne laissez jamais l'instrument pendre par les seules jointures."]},"bass-recorder":{"title":["Recorder","Flauta doce","Flûte à bec"],"steps":[["Check the joints","Plastic joints should slide together smoothly — never force them.","Verifique as juntas","As juntas de plástico devem encaixar sem esforço — nunca force.","Vérifiez les jointures","Les jointures en plastique doivent s'assembler facilement — ne forcez jamais."],["Join head to body","Hold each piece close to your hands, line up the holes, and twist gently.","Una a cabeça ao corpo","Segure cada peça perto das mãos, alinhe os furos e gire com cuidado.","Assemblez la tête et le corps","Tenez chaque pièce près de vos mains, alignez les trous et tournez doucement."],["Fit the foot joint","Align its small hole with the others and press it home gently.","Encaixe a junção do pé","Alinhe o pequeno furo com os outros e pressione com cuidado.","Installez le pied","Alignez son petit trou avec les autres et enfoncez doucement."],["Play warm, not hot","Warm the air with your breath; blow gently and cover holes fully.","Toque com ar quente","Aqueça o ar com a respiração; sopre suavemente e tampe bem os furos.","Jouez avec un air chaud","Réchauffez l'air avec votre souffle; soufflez doucement et bouchez bien les trous."],["Swab and dry","After playing, swab the bore and let the joints dry before storing.","Limpe e seque","Depois de tocar, limpe o interior e deixe as juntas secarem antes de guardar.","Nettoyez et séchez","Après le jeu, nettoyez le tube et laissez sécher les jointures avant de ranger."]],"care":["Use the neck strap and support the body with your other hand. If your model has a water trap, empty it after playing, then swab each joint.","Use a alça e sustente o corpo com a outra mão. Se o seu modelo tiver reservatório de água, esvazie-o depois de tocar e limpe cada junta.","Utilisez la sangle et soutenez le corps de l'autre main. Si votre modèle a un réservoir d'eau, videz-le après le jeu, puis nettoyez chaque jointure."]},"violin":{"title":["Strings","Cordas","Cordes"],"steps":[["Set up the bow","Tighten the hair until there is a small gap, then rosiness lightly. Never touch the hair with fingers.","Prepare o arco","Aperte as cerdas até ficar um pequeno espaço, depois passe resina levemente. Nunca toque nas cerdas com os dedos.","Préparez l'archet","Sercez les crins jusqu'à laisser un petit espace, puis appliquez légèrement de la colophane. Ne touchez jamais les crins avec les doigts."],["Check the instrument","Bridge standing straight, strings seated in the notches, fine tuners in place.","Verifique o instrumento","Ponte reta, cordas assentadas nos sulcos e afinadores presentes.","Vérifiez l'instrument","Chevalet droit, cordes bien placées dans les encoches et accordeurs en place."],["Tune the strings","Bring each string up slowly with the pegs or fine tuners.","Afine as cordas","Leve cada corda ao tom devagar com as cravetas ou afinadores.","Accordez les cordes","Montez chaque corde jusqu'à la hauteur voulue avec les chevilles ou les accordeurs."],["Play with a light touch","Keep the bow straight and let the string ring; do not press hard.","Toque com leveza","Mantenha o arco reto e deixe a corda vibrar; não pressione com força.","Jouez avec légèreté","Gardez l'archet droit et laissez la corde résonner; n'appuyez pas fort."],["After playing","Wipe strings and body, loosen the bow hair, and put it in the case.","Depois de tocar","Limpe cordas e corpo, afrouxe as cerdas do arco e guarde na capa.","Après le jeu","Essuyez les cordes et le corps, détendez les crins et rangez l'instrument dans son étui."]],"care":["Tune G–D–A–E and give the small body a steady hold under your chin.","Afine G–D–A–E e segure o corpo pequeno com firmeza sob o queixo.","Accordez G–D–A–E et tenez fermement le petit corps sous votre menton."]},"viola":{"title":["Strings","Cordas","Cordes"],"steps":[["Set up the bow","Tighten the hair until there is a small gap, then rosiness lightly. Never touch the hair with fingers.","Prepare o arco","Aperte as cerdas até ficar um pequeno espaço, depois passe resina levemente. Nunca toque nas cerdas com os dedos.","Préparez l'archet","Sercez les crins jusqu'à laisser un petit espace, puis appliquez légèrement de la colophane. Ne touchez jamais les crins avec les doigts."],["Check the instrument","Bridge standing straight, strings seated in the notches, fine tuners in place.","Verifique o instrumento","Ponte reta, cordas assentadas nos sulcos e afinadores presentes.","Vérifiez l'instrument","Chevalet droit, cordes bien placées dans les encoches et accordeurs en place."],["Tune the strings","Bring each string up slowly with the pegs or fine tuners.","Afine as cordas","Leve cada corda ao tom devagar com as cravetas ou afinadores.","Accordez les cordes","Montez chaque corde jusqu'à la hauteur voulue avec les chevilles ou les accordeurs."],["Play with a light touch","Keep the bow straight and let the string ring; do not press hard.","Toque com leveza","Mantenha o arco reto e deixe a corda vibrar; não pressione com força.","Jouez avec légèreté","Gardez l'archet droit et laissez la corde résonner; n'appuyez pas fort."],["After playing","Wipe strings and body, loosen the bow hair, and put it in the case.","Depois de tocar","Limpe cordas e corpo, afrouxe as cerdas do arco e guarde na capa.","Après le jeu","Essuyez les cordes et le corps, détendez les crins et rangez l'instrument dans son étui."]],"care":["Tune C–G–D–A and give the larger body extra support under the chin and shoulder rest.","Afine C–G–D–A e dê mais apoio ao corpo maior com o apoio de queixo e ombro.","Accordez C–G–D–A et soutenez davantage le corps plus grand avec la mentonnière et l'épaule."]},"cello":{"title":["Strings","Cordas","Cordes"],"steps":[["Set up the bow","Tighten the hair until there is a small gap, then rosiness lightly. Never touch the hair with fingers.","Prepare o arco","Aperte as cerdas até ficar um pequeno espaço, depois passe resina levemente. Nunca toque nas cerdas com os dedos.","Préparez l'archet","Sercez les crins jusqu'à laisser un petit espace, puis appliquez légèrement de la colophane. Ne touchez jamais les crins avec les doigts."],["Check the instrument","Bridge standing straight, strings seated in the notches, fine tuners in place.","Verifique o instrumento","Ponte reta, cordas assentadas nos sulcos e afinadores presentes.","Vérifiez l'instrument","Chevalet droit, cordes bien placées dans les encoches et accordeurs en place."],["Tune the strings","Bring each string up slowly with the pegs or fine tuners.","Afine as cordas","Leve cada corda ao tom devagar com as cravetas ou afinadores.","Accordez les cordes","Montez chaque corde jusqu'à la hauteur voulue avec les chevilles ou les accordeurs."],["Play with a light touch","Keep the bow straight and let the string ring; do not press hard.","Toque com leveza","Mantenha o arco reto e deixe a corda vibrar; não pressione com força.","Jouez avec légèreté","Gardez l'archet droit et laissez la corde résonner; n'appuyez pas fort."],["After playing","Wipe strings and body, loosen the bow hair, and put it in the case.","Depois de tocar","Limpe cordas e corpo, afrouxe as cerdas do arco e guarde na capa.","Après le jeu","Essuyez les cordes et le corps, détendez les crins et rangez l'instrument dans son étui."]],"care":["Set the endpin so the neck is at a comfortable height, sit centred with the instrument between your knees, tune C–G–D–A, and retract the endpin before closing the case.","Ajuste o espigão para o braço ficar numa altura confortável, sente-se com o instrumento entre os joelhos, afine C–G–D–A e recolha o espigão antes de fechar a capa.","Réglez la pique pour que le manche soit à une hauteur confortable, asseyez-vous avec l'instrument entre les genoux, accordez C–G–D–A et rentrez la pique avant de fermer l'étui."]},"trumpet":{"title":["Trumpet","Trompete","Trompette"],"steps":[["Insert the mouthpiece","Insert the mouthpiece with a gentle twist, never a knock.","Insira o bocal","Insira o bocal com um giro suave, nunca com um golpe.","Insérez l'embouchure","Insérez l'embouchure d'un geste doux, jamais en cognant."],["Check the slides","Make sure the slides move freely; return them roughly to starting position.","Verifique as válvulas de afinação","Certifique-se de que as válvulas se movem livremente; volte-as mais ou menos à posição inicial.","Vérifiez les coulisses","Vérifiez que les coulisses coulissent librement; remettez-les à peu près à leur position de départ."],["Oil the valves","Press each valve to make sure it moves freely, then oil it lightly.","Oleie as válvulas","Pressione cada válvula para verificar se se move livremente e lubrifique levemente.","Huilez les pistons","Appuyez sur chaque piston pour vérifier qu'il coulisse librement, puis huilez légèrement."],["Empty and swab","Empty the water key and swab the leadpipe after playing.","Esvazie e limpe","Esvazie a chave de água e limpe o tubo depois de tocar.","Videz et nettoyez","Videz le robinet et nettoyez le tube après le jeu."],["Wipe and store","Wipe the instrument and store it in the case.","Limpe e guarde","Limpe o instrumento e guarde-o na capa.","Essuyez et rangez","Essuyez l'instrument et rangez-le dans son étui."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"flute":{"title":["Flute","Flauta","Flûte"],"steps":[["Join the sections","Join head, body and foot joint, lining up the lip plate and the foot-joint hole before twisting gently.","Una as partes","Una a cabeça, o corpo e a junção do pé, alinhando a platina e o furo do pé antes de girar com cuidado.","Assemblez les parties","Assemblez la tête, le corps et le pied en alignant la plaque et le trou du pied avant de tourner doucement."],["Check the cork","Check the cork position in the head joint if the sound feels weak.","Verifique a rolha","Verifique a posição da rolha na cabeça se o som parecer fraco.","Vérifiez le bouchon","Vérifiez la position du bouchon dans la tête si le son semble faible."],["Relax your fingers","Hold with relaxed fingers so the pads seal without crushing them.","Relaxe os dedos","Segure com os dedos relaxados para que as almofadas vedem sem apertar demais.","Détendez les doigts","Tenez avec les doigts détendus pour que les tampons scellent sans écraser."],["Swab the inside","Swab the inside after playing and let the pads dry.","Limpe o interior","Limpe o interior depois de tocar e deixe as almofadas secarem.","Nettoyez l'intérieur","Nettoyez l'intérieur après le jeu et laissez sécher les tampons."],["Wipe and store","Wipe the instrument and store it in the case.","Limpe e guarde","Limpe o instrumento e guarde-o na capa.","Essuyez et rangez","Essuyez l'instrument et rangez-le dans son étui."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"clarinet":{"title":["Clarinet","Clarinete","Clarinette"],"steps":[["Fit the reed","Soften the reed in water for a minute, then slide it under the ligature with the tip facing the opening.","Coloque a palheta","Amoleça a palheta na água por um minuto e deslize-a sob a braçadeira com a ponta voltada para a abertura.","Placez l'anche","Ramollissez l'anche dans l'eau une minute, puis glissez-la sous la ligature, la pointe vers l'ouverture."],["Join the sections","Join barrel, upper joint, lower joint and bell, using a little cork grease if needed.","Una as partes","Una o barril, a junta superior, a junta inferior e a campana, usando um pouco de graxa se necessário.","Assemblez les parties","Assemblez le barillet, la jointure supérieure, la jointure inférieure et le pavillon avec un peu de graisse si nécessaire."],["Tighten the ligature","Tighten the ligature only enough to hold the reed.","Aperte a braçadeira","Aperte a braçadeira apenas o suficiente para segurar a palheta.","Serrez la ligature","Serrez la ligature juste assez pour maintenir l'anche."],["Swab the bore","Swab the bore after playing and dry the reed on a flat surface.","Limpe o tubo","Limpe o tubo depois de tocar e seque a palheta numa superfície plana.","Nettoyez le tube","Nettoyez le tube après le jeu et séchez l'anche sur une surface plane."],["Store reeds flat","Store reeds flat in a reed case.","Guarde as palhetas","Guarde as palhetas num estojo próprio, deitadas.","Rangez les anches","Rangez les anches à plat dans leur boîtier."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"alto-saxophone":{"title":["Alto Saxophone","Saxofone Alto","Saxophone Alto"],"steps":[["Attach the neck","Attach the neck and tighten the screw gently.","Prenda o pescoço","Prenda o pescoço e aperte o parafuso com cuidado.","Fixez le col","Fixez le col et serrez doucement la vis."],["Fit the reed","Fit the reed under the ligature, tip aligned with the mouthpiece tip.","Coloque a palheta","Coloque a palheta sob a braçadeira, com a ponta alinhada à ponta do bocal.","Placez l'anche","Placez l'anche sous la ligature, la pointe alignée avec celle de l'embouchure."],["Use the neck strap","Use the neck strap so the instrument rests on your body, not your hands.","Use a alça","Use a alça para que o instrumento descanse no corpo, não nas mãos.","Utilisez la sangle","Utilisez la sangle pour que l'instrument repose sur votre corps, pas sur vos mains."],["Join the sections","Join the body, bow and bell with a gentle twist.","Una as partes","Una o corpo, a curva e a campana com um giro suave.","Assemblez les parties","Assemblez le corps, la courbure et le pavillon d'un geste doux."],["Swab the body","Swab the body and dry the reed after playing.","Limpe o corpo","Limpe o corpo e seque a palheta depois de tocar.","Nettoyez le corps","Nettoyez le corps et séchez l'anche après le jeu."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"oboe":{"title":["Oboe","Oboé","Hautbois"],"steps":[["Soak the reed","Soak the reed until it is ready; handle it by the cork, not the tip.","Umedeça a palheta","Umedeça a palheta até ficar pronta; segure-a pela rolha, não pela ponta.","Faites tremper l'anche","Faites tremper l'anche jusqu'à ce qu'elle soit prête; tenez-la par le liège, pas par la pointe."],["Join the joints","Join the top joint, lower joint and bell carefully — the tenons are delicate.","Una as juntas","Una a junta superior, a junta inferior e a campana com cuidado — os encaixes são delicados.","Assemblez les jointures","Assemblez la jointure supérieure, la jointure inférieure et le pavillon avec soin — les tenons sont fragiles."],["Use a supported rest","Use a supported thumb rest and keep fingers relaxed over the holes.","Use apoio","Use um apoio para o polegar e mantenha os dedos relaxados sobre os furos.","Utilisez un support","Utilisez un support de pouce et gardez les doigts détendus sur les trous."],["Swab each joint","Swab each joint after playing.","Limpe cada junta","Limpe cada junta depois de tocar.","Nettoyez chaque jointure","Nettoyez chaque jointure après le jeu."],["Store the reed","Store the reed in its case and the instrument in its case.","Guarde a palheta","Guarde a palheta no estojo e o instrumento na capa.","Rangez l'anche","Rangez l'anche dans son boîtier et l'instrument dans son étui."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"bassoon":{"title":["Bassoon","Fagote","Basson"],"steps":[["Get support","Sit or stand with support — use the seat strap or floor peg.","Garanta apoio","Sente-se ou fique em pé com apoio — use a alça ou o espigão.","Installez un support","Asseyez-vous ou tenez-vous avec un support — utilisez la sangle ou la pique."],["Fit the reed","Fit the reed on the bocal with a gentle twist.","Coloque a palheta","Coloque a palheta no bocal com um giro suave.","Placez l'anche","Placez l'anche sur le bec d'un geste doux."],["Join the sections","Join wing joint, boot, long joint and bell, lining up the keys before pressing together.","Una as partes","Una a junta da asa, a bota, a junta longa e a campana, alinhando as chaves antes de apertar.","Assemblez les parties","Assemblez la jointure d'aile, la botte, la jointure longue et le pavillon en alignant les clés avant de presser."],["Swab the joints","Swab the joints after playing.","Limpe as juntas","Limpe as juntas depois de tocar.","Nettoyez les jointures","Nettoyez les jointures après le jeu."],["Dry the reed","Dry the reed and store it flat.","Seque a palheta","Seque a palheta e guarde-a deitada.","Séchez l'anche","Séchez l'anche et rangez-la à plat."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"trombone":{"title":["Trombone","Trombone","Trombone"],"steps":[["Put the slide together","Put the slide together and hold it at its balance point so it cannot drop.","Monte a vara","Monte a vara e segure-a no ponto de equilíbrio para que não caia.","Assemblez la coulisse","Assemblez la coulisse et tenez-la à son point d'équilibre pour éviter qu'elle tombe."],["Check the water key","Check the water key and empty it when needed.","Verifique a chave de água","Verifique a chave de água e esvazie-a quando necessário.","Vérifiez le robinet","Vérifiez le robinet et videz-le si nécessaire."],["Care for the slide","Apply slide cream/oil and move the slide gently to spread it.","Cuide da vara","Aplique creme/óleo para vara e mova-a suavemente para espalhar.","Entretenez la coulisse","Appliquez de la crème/huile et déplacez doucement la coulisse pour la répartir."],["Swab the mouthpiece","Swab the mouthpiece and leadpipe after playing.","Limpe o bocal","Limpe o bocal e o tubo depois de tocar.","Nettoyez l'embouchure","Nettoyez l'embouchure et le tube après le jeu."],["Store with care","Store upright or flat in the case; never rest it on the slide alone.","Guarde com cuidado","Guarde em pé ou deitado na capa; nunca apoie-o apenas na vara.","Rangez avec soin","Rangez debout ou à plat dans l'étui; ne le posez jamais uniquement sur la coulisse."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"french-horn":{"title":["French Horn","Trompa","Cor d'harmonie"],"steps":[["Insert the mouthpiece","Insert the mouthpiece with a gentle twist, never a knock.","Insira o bocal","Insira o bocal com um giro suave, nunca com um golpe.","Insérez l'embouchure","Insérez l'embouchure d'un geste doux, jamais en cognant."],["Check the leadpipe","Check the leadpipe and water key; empty any water.","Verifique o tubo","Verifique o tubo e a chave de água; esvazie qualquer água.","Vérifiez le tube","Vérifiez le tube et le robinet; videz l'eau éventuelle."],["Check the rotors","Press each rotor to be sure it springs back; oil sparingly if sticky.","Verifique os pistões rotativos","Pressione cada pistão para garantir que volta; lubrifique pouco se estiver pesado.","Vérifiez les pistons rotatifs","Appuyez sur chaque piston pour vérifier qu'il revient; huilez légèrement si besoin."],["Place your hand","Place your hand correctly in the bell for a centred sound.","Coloque a mão","Coloque a mão corretamente na campana para um som centralizado.","Placez la main","Placez correctement la main dans le pavillon pour un son centré."],["Wipe and swab","Wipe and swab after playing, then store in the case.","Limpe e guarde","Limpe e enxugue depois de tocar, depois guarde na capa.","Essuyez et rangez","Essuyez et nettoyez après le jeu, puis rangez dans l'étui."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"euphonium":{"title":["Euphonium","Eufônio","Euphonium"],"steps":[["Insert the mouthpiece","Insert the mouthpiece with a gentle twist.","Insira o bocal","Insira o bocal com um giro suave.","Insérez l'embouchure","Insérez l'embouchure d'un geste doux."],["Oil the valves","Oil the valves and check each one springs back.","Oleie as válvulas","Oleie as válvulas e verifique se cada uma volta ao lugar.","Huilez les pistons","Huilez les pistons et vérifiez que chacun revient."],["Check the slides","Make sure the slides move freely; return them roughly to starting position.","Verifique as válvulas de afinação","Certifique-se de que as válvulas se movem livremente; volte-as mais ou menos à posição inicial.","Vérifiez les coulisses","Vérifiez que les coulisses coulissent librement; remettez-les à peu près à leur position de départ."],["Empty and swab","Empty the water keys and swab the leadpipe.","Esvazie e limpe","Esvazie as chaves de água e limpe o tubo.","Videz et nettoyez","Videz les robinets et nettoyez le tube."],["Wipe and store","Wipe the instrument and store it in the case.","Limpe e guarde","Limpe o instrumento e guarde-o na capa.","Essuyez et rangez","Essuyez l'instrument et rangez-le dans son étui."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"tuba":{"title":["Tuba","Tuba","Tuba"],"steps":[["Use a stand","Set the instrument on a stand or your lap — never let it rest on its valves.","Use um suporte","Coloque o instrumento num suporte ou no colo — nunca descanse sobre as válvulas.","Utilisez un support","Posez l'instrument sur un support ou sur vos genoux — jamais sur les pistons."],["Insert the mouthpiece","Insert the mouthpiece gently and check the leadpipe.","Insira o bocal","Insira o bocal com cuidado e verifique o tubo.","Insérez l'embouchure","Insérez l'embouchure doucement et vérifiez le tube."],["Oil the valves","Oil the valves and move the slides freely.","Oleie as válvulas","Oleie as válvulas e mova as válvulas de afinação livremente.","Huilez les pistons","Huilez les pistons et déplacez librement les coulisses."],["Empty the water keys","Empty the water keys after playing; a tuba collects a lot of water.","Esvazie a água","Esvazie as chaves de água depois de tocar; a tuba acumula muita água.","Videz les robinets","Videz les robinets après le jeu; une tuba accumule beaucoup d'eau."],["Lift, don't drag","Lift, don't drag, and store in the case.","Levante, não arraste","Levante, não arraste, e guarde na capa.","Soulevez, ne traînez pas","Soulevez, ne traînez pas, et rangez dans l'étui."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"glockenspiel":{"title":["Glockenspiel","Glockenspiel","Glockenspiel"],"steps":[["Set the height","Set it on its stand at about belly-button height.","Ajuste a altura","Coloque-o no suporte mais ou menos na altura do umbigo.","Réglez la hauteur","Placez-le sur son support à peu près à hauteur du nombril."],["Use soft mallets","Use yarn or rubber mallets — hard sticks can damage the bars.","Use baquetas macias","Use baquetas de lã ou borracha — bastões duros podem danificar as barras.","Utilisez des maillets souples","Utilisez des maillets en laine ou en caoutchouc — les baguettes dures peuvent abîmer les lames."],["Strike the centre","Strike the centre of the bar and let it ring; do not hold the mallet on the bar.","Bata no centro","Bata no centro da barra e deixe soar; não segure a baqueta sobre a barra.","Frappez le centre","Frappez le centre de la lame et laissez résonner; ne maintenez pas le maillet sur la lame."],["Wipe the bars","Wipe the bars with a soft dry cloth.","Limpe as barras","Limpe as barras com um pano macio e seco.","Essuyez les lames","Essuyez les lames avec un chiffon doux et sec."],["Cover or case it","Cover or case it when finished.","Cubra ou guarde","Cubra ou guarde na capa quando terminar.","Couvrez ou rangez","Couvrez ou rangez dans son étui lorsque vous avez terminé."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]},"snare-drum":{"title":["Snare Drum","Caixa","Caisse claire"],"steps":[["Set the height","Set it on its stand at about belly-button height and tighten the legs so it cannot wobble.","Ajuste a altura","Coloque-a no suporte mais ou menos na altura do umbigo e aperte as pernas para não balançar.","Réglez la hauteur","Placez-la sur son support à peu près à hauteur du nombril et serrez les pieds pour éviter qu'elle bouge."],["Check the heads","Check the heads — they should be firm but not drum-tight; even tension all round.","Verifique as peles","Verifique as peles — devem estar firmes, mas não demasiado tensas; tensão uniforme.","Vérifiez les peaux","Vérifiez les peaux — fermes mais pas trop tendues; tension uniforme."],["Check the snare wires","Check the snare wires are seated and the throw-off is engaged.","Verifique as cordas","Verifique se as cordas da caixa estão assentadas e o mecanismo está engatado.","Vérifiez les timbres","Vérifiez que les timbres sont bien en place et que le mécanisme est engagé."],["Play with relaxed sticks","Play with relaxed sticks near the middle of the head.","Toque com baquetas relaxadas","Toque com as baquetas relaxadas perto do centro da pele.","Jouez avec des baguettes détendues","Jouez avec des baguettes détendues près du centre de la peau."],["Wipe and loosen","Wipe the hoop and heads, then loosen the stand before storing.","Limpe e afrouxe","Limpe o aro e as peles, depois afrouxe o suporte antes de guardar.","Essuyez et desserrez","Essuyez le cerceau et les peaux, puis desserrez le support avant de ranger."]],"care":["No external links for now — keep care instructions on the device.","Sem links externos por agora — mantenha as instruções no dispositivo.","Pas de liens externes pour l'instant — gardez les instructions sur l'appareil."]}};
function readyLang() { return (typeof window.getLang === 'function') ? window.getLang() : 'en'; }
function readyText(triple) { if (!triple) return ''; var lang = readyLang(); return triple[lang === 'pt' ? 1 : lang === 'fr' ? 2 : 0] || triple[0] || ''; }
function readyStepTitle(step) { return [step[0], step[2], step[4]]; }
function readyStepText(step) { return [step[1], step[3], step[5]]; }
function readyChapter(id) { return READY_CHAPTERS[id] || READY_CHAPTERS['ukulele']; }
// ── RENDER: MAP SCREEN ─────────────────────────────────────────────────────
// ── RENDER: QUICK TOUR ─────────────────────────────────────────────────────
// A short, skippable walkthrough shown the first time a student picks an
// instrument. Slides are instrument-aware (uses the first note's fingering
// art) and can be replayed any time from the lesson map.
function buildTutorialSlides(inst) {
  const firstNote = getNoteLessons(inst.id)[0];
  const noteArt = firstNote
    ? `<div class="tutorial-visual">${Graphics.fingeringSVG(inst.fingeringType, firstNote.fingeringState, inst.accentColor, 92, inst.splitHoles || [], firstNote.splitHoleState || {})}${Graphics.staffSVG({ pos: firstNote.staffStep, accidental: firstNote.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 74 })}</div>`
    : '';
  const instrumentArt = `<div class="tutorial-visual tutorial-visual-icon">${Graphics.instrumentIconSVG(inst.id, 96)}</div>`;
  return [
    {
      icon: '\u{1F389}',
      title: `${t("You're set up on")} ${t(inst.name)}`,
      body: t('Welcome! This is a one-minute tour of how the app works. You can skip it and replay it any time from your lesson map.'),
      visual: instrumentArt,
    },
    {
      icon: '\u{1F5FA}\uFE0F',
      title: t('Follow your lesson path'),
      body: tFill('Every note and song is a stop on your {name} map. Finish one step to unlock the next — a 🔒 just means the step before it is still waiting.', { name: t(inst.shortName) })
    },
    {
      icon: '\u{1F440}',
      title: t('See it, then check it'),
      body: t('Each new note shows its name, sound, and fingering. Tap "Hear it," then answer a quick check to lock the note in.'),
      visual: noteArt,
    },
    {
      icon: '\u{1F3B5}',
      title: t('Play it yourself'),
      body: t('Then play the note on your instrument. Songs walk you through one note at a time before you take the quiz.'),
    },
    {
      icon: '\u{1F94B}',
      title: t('Practice and tools'),
      body: t('Finger-gym sprints build speed, and the floating metronome and tuner (bottom right) keep you steady and in tune.'),
    },
    {
      icon: '\u2B50',
      title: t('Watch yourself grow'),
      body: t('You earn XP, streaks, and badges as you play. Ready? Let\'s play!'),
    },
  ];
}

function renderTutorialScreen() {
  const inst = getInstrument(APP.instrumentId) || CURRICULUM[INSTRUMENT_ORDER[0]];
  const slides = buildTutorialSlides(inst);
  const i = Math.min(Math.max(APP.tutorialIndex || 0, 0), slides.length - 1);
  const slide = slides[i];
  const last = i === slides.length - 1;
  const art = slide.visual || `<div class="tutorial-emoji">${slide.icon}</div>`;
  const dots = slides.map((_, n) => `<span class="tutorial-dot${n === i ? ' active' : ''}${n < i ? ' done' : ''}"></span>`).join('');
  return `
    <div class="screen active tutorial-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="tutorial-finish" title="${t('Skip the tour')}">\u2715</button>
        <div class="header-title">${t('Quick tour')}</div>
      </div>
      <div class="tutorial-body">
        <div class="tutorial-art">${art}</div>
        <h2 class="tutorial-title">${slide.title}</h2>
        <p class="tutorial-text">${slide.body}</p>
        <div class="tutorial-dots">${dots}</div>
      </div>
      <div class="action-bar">
        <div class="tutorial-actions">
          <button class="btn btn-secondary" data-action="tutorial-back" ${i === 0 ? 'disabled' : ''}>${t('Back')}</button>
          <button class="btn btn-primary" data-action="tutorial-next">${last ? t('Start playing') : t('Next')}</button>
        </div>
      </div>
    </div>`;
}

// ── RENDER: FINGERING CHART (LOOKUP) ───────────────────────────────────────
// A quick-reference chart of every note an instrument teaches. It is a lookup
// companion — the whole chart is available from the start, with learned notes
// highlighted, so it works alongside a method book.
function renderLookupScreen() {
  const inst = getInstrument(APP.instrumentId);
  const notes = getNoteLessons(APP.instrumentId);
  const learnedIds = new Set(getLearnedNotes(APP.instrumentId).map(l => l.id));

  if (!notes.length) {
    return `
      <div class="screen active lookup-screen">
        <div class="app-header">
          <button class="header-back" aria-label="${t('Back')}" data-action="close-lookup">\u2190</button>
          <div class="header-title">${t('Fingering chart')} \u00b7 ${t(inst.shortName)}</div>
        </div>
        <div class="lesson-body">
          <div class="practice-intro">${t('No notes to show yet.')}</div>
        </div>
      </div>`;
  }

  let selected = notes.find(l => l.id === APP.lookupId);
  if (!selected) selected = notes[0];
  APP.lookupId = selected.id;

  const bigFingering = Graphics.fingeringSVG(inst.fingeringType, selected.fingeringState, inst.accentColor, 120, inst.splitHoles || [], selected.splitHoleState || {});
  const staffSvg = Graphics.staffSVG({ pos: selected.staffStep, accidental: selected.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 130 });

  const cards = notes.map(l => {
    const learned = learnedIds.has(l.id);
    const cls = 'lookup-card'
      + (l.id === selected.id ? ' lookup-card-active' : '')
      + (learned ? '' : ' lookup-card-locked');
    const svg = Graphics.fingeringSVG(inst.fingeringType, l.fingeringState, learned ? inst.accentColor : 'var(--dg-ink-dim)', 46, inst.splitHoles || [], l.splitHoleState || {});
    return `
      <button class="${cls}" data-action="lookup-select" data-id="${l.id}" aria-label="${escapeHtml(t(l.noteName))}">
        <div class="lookup-card-svg">${svg}</div>
        <div class="lookup-card-name">${escapeHtml(t(l.noteName))}</div>
      </button>`;
  }).join('');

  return `
    <div class="screen active lookup-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="close-lookup">\u2190</button>
        <div class="header-title">${t('Fingering chart')} \u00b7 ${t(inst.shortName)}</div>
      </div>
      <div class="lesson-body">
        <div class="lookup-detail">
          <div class="lookup-diagrams">
            <div class="lookup-diagram">
              <div class="lookup-diagram-label">${t('Fingering')}</div>
              ${bigFingering}
            </div>
            <div class="lookup-diagram">
              <div class="lookup-diagram-label">${t('On the staff')}</div>
              ${staffSvg}
            </div>
          </div>
          <div class="lookup-name">${escapeHtml(t(selected.noteName))}</div>
          <div class="lookup-desc">${escapeHtml(t(selected.description || ''))}</div>
          <button class="btn btn-secondary btn-wide" data-action="lookup-hear">\u{1F50A} ${t('Hear it')}</button>
        </div>
        <div class="lookup-grid-label">${learnedIds.size} ${t('of')} ${notes.length} ${t('notes learned')}</div>
        <div class="lookup-grid">${cards}</div>
      </div>
    </div>`;
}

function renderPlanCard(instrumentId) {
  const plan = getTodayPlan(instrumentId);
  if (!plan.items.length) return '';
  const done = plan.items.filter(i => i.done).length;
  const total = plan.items.length;
  const rows = plan.items.map(it => {
    let label = t('Practice');
    if (it.type === 'note') {
      const n = findLessonById(instrumentId, it.targetId);
      label = tFill('Review {name}', { name: n ? t(n.noteName) : t('note') });
    } else if (it.type === 'song') {
      const s = findLessonById(instrumentId, it.targetId);
      label = tFill('Play {name}', { name: s ? t(s.noteName) : t('song') });
    } else if (it.type === 'sprint') {
      label = t(it.mode === SPRINT_MODES.FINGER ? 'Finger gym sprint' : 'Sight-reading sprint');
    }
    const icon = it.type === 'sprint' ? '\u{26A1}' : '\u{1F3B5}';
    return `
      <div class="plan-item ${it.done ? 'plan-item-done' : ''}">
        <div class="plan-item-icon">${it.done ? '\u2713' : icon}</div>
        <div class="plan-item-text">
          <div class="plan-item-name">${escapeHtml(label)}</div>
          <div class="plan-item-reason">${escapeHtml(it.reason || '')}</div>
        </div>
        ${it.done
          ? '<div class="plan-item-tag">Done</div>'
          : `<button class="btn btn-secondary plan-item-btn" data-action="plan-start" data-item="${it.id}">${t('Start')}</button>`}
      </div>`;
  }).join('');
  const allDone = done === total;
  return `
    <div class="plan-card ${allDone ? 'plan-card-done' : ''}">
      <div class="plan-header">
        <div class="plan-title">${t("Today's Plan")}</div>
        <div class="plan-count">${done}/${total}</div>
      </div>
      <div class="plan-items">${rows}</div>
      ${allDone ? '<div class="plan-done-note">\u{1F389} ' + t('All done — nice work!') + '</div>' : ''}
    </div>`;
}

// ── RENDER: INSTRUMENT READY ───────────────────────────────────────────────
function renderReadyScreen() {
  const inst = getInstrument(APP.instrumentId);
  const chapter = readyChapter(APP.instrumentId);
  const prog = getInstrumentProgress(APP.instrumentId);
  const art = Graphics.instrumentIconSVG(inst.id, 96);
  const steps = chapter.steps.map((step, i) => `
    <li class="first-sound-step">
      <span class="step-num">${i + 1}</span>
      <div><strong>${escapeHtml(readyText(readyStepTitle(step)))}</strong><p>${escapeHtml(readyText(readyStepText(step)))}</p></div>
    </li>`).join('');
  return `
    <div class="screen active ready-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="close-ready">←</button>
        <div class="header-title">${escapeHtml(readyText(READY_UI.careTitle))}</div>
      </div>
      <div class="lesson-body">
        <div class="first-sound-hero">${art}</div>
        <h1 class="lesson-title">${escapeHtml(t(inst.shortName))}</h1>
        <p class="lesson-desc">${escapeHtml(readyText(READY_UI.readyCardSub))}</p>
        <ol class="first-sound-steps">${steps}</ol>
        <div class="first-sound-tip"><strong>${escapeHtml(readyText(READY_UI.careTitle))}</strong> ${escapeHtml(readyText(chapter.care))}</div>
      </div>
      <div class="action-bar">
        <button class="btn btn-primary btn-wide" data-action="ready-done">${escapeHtml(prog.readySeen ? readyText(READY_UI.back) : readyText(READY_UI.imReady))}</button>
      </div>
    </div>`;
}

// ── RENDER: FIRST SOUND ────────────────────────────────────────────────────\u2500\u2500\u2500\u2500
function renderFirstSoundScreen() {
  const inst = getInstrument(APP.instrumentId);
  const content = FIRST_SOUND_CONTENT.recorder;
  const seen = getFirstSoundSeen(APP.instrumentId);
  const firstNote = getNoteLessons(APP.instrumentId)[0];
  const steps = content.steps.map((step, i) => `
    <li class="first-sound-step">
      <span class="first-sound-step-num">${i + 1}</span>
      <span class="first-sound-step-text">${escapeHtml(t(step))}</span>
    </li>`).join('');
  const hearBtn = firstNote
    ? `<button class="btn btn-secondary btn-wide" data-action="first-sound-hear" style="margin-top:4px">\u{1F50A} ${t('Hear a target note')}</button>`
    : '';

  return `
    <div class="screen active first-sound-screen">
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="close-first-sound">\u2190</button>
        <div class="header-title">${t('First sound')} \u00b7 ${t(inst.shortName)}</div>
      </div>
      <div class="lesson-body">
        <div class="first-sound-hero">${content.emoji}</div>
        <div class="first-sound-title">${escapeHtml(t(content.title))}</div>
        <div class="first-sound-intro">${escapeHtml(t(content.intro))}</div>
        <ol class="first-sound-steps">${steps}</ol>
        <div class="first-sound-tip"><strong>${t('Tip')}</strong> ${escapeHtml(t(content.tip))}</div>
        ${hearBtn}
        <div class="action-bar">
          <button class="btn btn-primary btn-wide" data-action="first-sound-done">${seen ? t('Back to my path') : t('Got it \u2014 let\u2019s play!')}</button>
        </div>
      </div>
    </div>`;
}

function renderMapScreen() {
  const inst = getInstrument(APP.instrumentId);
  const prog = getInstrumentProgress(APP.instrumentId);
  const allImported = JSON.parse(LS.getItem(IMPORTED_SONGS_KEY) || '{}');
  const instImported = (allImported[APP.instrumentId] || []).filter(s => s && s.noteIds);
  const pathLessons = inst.lessons.filter(l => !l.libraryOnly);
  const total = pathLessons.length + instImported.length;
  const doneCount = pathLessons.filter(l => prog.completed[l.id]).length + instImported.filter(s => prog.completed[s.id]).length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  const nextLessonIndex = inst.lessons.findIndex((l, i) => l && !l.libraryOnly && !prog.completed[l.id] && isLessonUnlocked(APP.instrumentId, i));
  const nextLesson = nextLessonIndex >= 0 ? inst.lessons[nextLessonIndex] : null;
  const learnedCount = getLearnedNotes(APP.instrumentId).length;
  const practiceReady = learnedCount >= 2;
  const bestSight = getSprintBest(APP.instrumentId, SPRINT_MODES.SIGHT);
  const bestFinger = getSprintBest(APP.instrumentId, SPRINT_MODES.FINGER);
  const bestLine = practiceReady && (bestSight || bestFinger)
    ? `<div class="practice-banner-best">${tFill('Best: {sight} names · {finger} fingerings', { sight: bestSight, finger: bestFinger })}</div>`
    : '';

  const nodes = inst.lessons.map((lesson, i) => {
    if (lesson.libraryOnly) return '';
    const unlocked = isLessonUnlocked(APP.instrumentId, i);
    const completed = !!prog.completed[lesson.id];
    const isReview = isReviewLesson(lesson);
    const starCount = completed ? prog.completed[lesson.id].stars : 0;

    let stateCls = 'locked';
    let inner = `<span class="map-node-lock">\u{1F512}</span>`;
    let masteryHtml = '';
    let label = t(lesson.noteName);

    if (isReview && unlocked && completed) {
      stateCls = 'review-done';
      inner = `<span class="map-node-icon">⟳</span>`;
    } else if (isReview && unlocked && !completed) {
      stateCls = 'review-available';
      inner = `<span class="map-node-icon">⟳</span>`;
    } else if (completed) {
      stateCls = 'done';
      const stars = prog.completed[lesson.id].stars;
      const mastery = getNoteMastery(APP.instrumentId, lesson.id);
      const masteryLevel = getMasteryLevel(mastery);
      inner = `<span class="map-node-note">${escapeHtml(t(lesson.noteName))}</span><span class="map-node-star">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</span>`;
      masteryHtml = `<div class="map-node-mastery mastery-${masteryLevel}">${getMasteryLabel(masteryLevel)}</div>`;
    } else if (unlocked && !completed) {
      stateCls = 'current';
      inner = `<span class="map-node-note">${escapeHtml(t(lesson.noteName))}</span>`;
    } else if (unlocked) {
      stateCls = 'available';
      inner = `<span class="map-node-note">${escapeHtml(t(lesson.noteName))}</span>`;
    }

    const connector = i === 0 ? '' : `<div class="map-connector ${prog.completed[inst.lessons[i-1].id] ? 'done' : ''}"></div>`;
    const action = unlocked ? `data-action="open-lesson" data-index="${i}"` : `data-action="locked-node"`;

    const refIcon = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
    const refBtn = unlocked && !isReview && !isSongLesson(lesson)
      ? `<button class="map-ref-btn" data-action="open-reference" data-index="${i}" title="${t('View reference')}">${refIcon}</button>`
      : '';

    return `
      <div class="map-node-wrap">
        <div class="lesson-node ${stateCls}">
          <button class="node-main" ${action}${unlocked ? '' : ' disabled'}>
            <span class="lesson-icon ${isSongLesson(lesson) ? 'song' : 'note'}">${isReview ? '⟳' : (unlocked ? escapeHtml(String(label).charAt(0)) : '🔒')}</span>
            <span class="node-copy">
              <span class="node-title">${label}</span>
              <span class="node-desc">${isSongLesson(lesson) ? t('Song') : t('Note')}</span>
            </span>
            <span class="node-status">${completed ? `<span class="stars">${'★'.repeat(starCount)}${'☆'.repeat(3 - starCount)}</span>` : (unlocked ? '<span class="node-go">›</span>' : '<span>🔒</span>')}</span>
          </button>
          ${unlocked && !isReview && !isSongLesson(lesson) ? `<button class="node-reference" data-action="open-reference" data-index="${i}" aria-label="${t('View reference')}">👁</button>` : ''}
        </div>
      </div>`;
  }).join('');

  const importedNodes = instImported.map((s, i) => {
    const completed = !!prog.completed[s.id];
    const stateCls = completed ? 'done' : 'current';
    const stars = completed ? prog.completed[s.id].stars : 0;
    const inner = completed
      ? `<span class="map-node-note">${escapeHtml(t(s.noteName))}</span><span class="map-node-star">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</span>`
      : `<span class="map-node-note">${escapeHtml(t(s.noteName))}</span>`;
    const prevId = i === 0 ? inst.lessons[inst.lessons.length - 1]?.id : instImported[i - 1]?.id;
    const prevDone = prevId ? !!prog.completed[prevId] : false;
    const connector = inst.lessons.length > 0 || i > 0 ? `<div class="map-connector ${prevDone ? 'done' : ''}"></div>` : '';
    return `
      <div class="map-node-wrap">
        <div class="lesson-node ${stateCls}">
          <button class="node-main" data-action="open-imported-song" data-imported-index="${i}">
            <span class="lesson-icon song">♫</span>
            <span class="node-copy">
              <span class="node-title">${escapeHtml(t(s.noteName))}</span>
              <span class="node-desc">${t('Imported')}</span>
            </span>
            <span class="node-status">${completed ? `<span class="stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</span>` : '<span class="node-go">›</span>'}</span>
          </button>
          <button class="node-reference" data-action="delete-imported-song" data-imported-index="${i}" aria-label="${t('Delete imported song')}">✕</button>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="screen active">
      <div class="app-header">
        <div class="brand"><img class="brand-logo" src="${logoSrc()}" alt="Preludio Recorder"><div class="brand-sub">${escapeHtml(t(inst.shortName))}</div></div>
        <div class="header-actions">
          <button class="icon-btn" data-action="go-select" aria-label="${t('Back')}" title="${t('Back')}">←</button>
          <button class="icon-btn" data-action="open-game" aria-label="${t('Practice drills')}" title="${t('Practice drills')}">🎯</button>
          <button class="icon-btn" data-action="open-first-sound" aria-label="${t('First sound')}" title="${t('First sound')}">♪</button>
          <button class="icon-btn" data-action="open-settings" aria-label="${t('Settings')}" title="${t('Settings')}">⚙</button>
        </div>
      </div>
      <div class="course-progress">
        <div class="course-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="course-progress-fill" style="width:${pct}%"></div></div>
        <div class="course-progress-label">${doneCount} / ${total}</div>
      </div>
      <section class="continue-card">
        <div class="continue-copy">
          <div class="continue-kicker">${t('Continue where you left off')}</div>
          <div class="continue-title">${escapeHtml(nextLesson ? t(nextLesson.noteName) : t('All lessons complete'))}</div>
          <div class="continue-sub">${escapeHtml(t(inst.shortName))} · ${nextLessonIndex >= 0 ? nextLessonIndex + 1 : total} / ${total}</div>
        </div>
        ${nextLessonIndex >= 0 ? `<button class="btn" data-action="open-lesson" data-index="${nextLessonIndex}">${t('Start')}</button>` : ''}
      </section>
      <div class="stats-row">
        <div class="stat-card"><div class="stat-value">${getLevel()}</div><div class="stat-label">${t('Level')}</div></div>
        <div class="stat-card"><div class="stat-value">${getTotalXp()}</div><div class="stat-label">${t('XP')}</div></div>
        <div class="stat-card"><div class="stat-value">${getCurrentStreak()}</div><div class="stat-label">${t('Day streak')}</div></div>
      </div>
      <div class="map-body">
        <button class="report-open" data-action="open-report">📋 ${t('Progress report')}</button>
        <button class="report-open" data-action="open-song-library">♫ ${t('Try a song')}</button>
        <button class="report-open" data-action="open-lookup">🎼 ${t('Fingering chart')}</button>
        <button class="tour-link" data-action="open-tutorial">${t('How this app works')}</button>
        <button class="ready-card${prog.readySeen ? ' done' : ''}" data-action="open-ready">
          <span class="ready-icon" aria-hidden="true">${prog.readySeen ? '✓' : '🧰'}</span>
          <span class="ready-copy"><strong>${escapeHtml(t('Get your instrument ready'))}</strong><small>${escapeHtml(t('Assembly and simple care, before your first sound.'))}</small></span>
          <span class="ready-status">${escapeHtml(prog.readySeen ? t('Done') : t('Get ready'))}</span><span class="cta-arrow">›</span>
        </button>
        <button class="first-sound-cta${getFirstSoundSeen(APP.instrumentId) ? ' first-sound-cta-seen' : ''}" data-action="open-first-sound">
          <span class="cta-icon" aria-hidden="true">♪</span>
          <span class="cta-copy"><strong>${getFirstSoundSeen(APP.instrumentId) ? t('Warm up your sound') : t('New here? Make your first sound')}</strong><small>${getFirstSoundSeen(APP.instrumentId) ? t('Breathing and tone reminders before you play.') : t('A quick guide to your first sound, before note one.')}</small></span>
          <span class="cta-arrow">›</span>
        </button>
        <button class="practice-banner${practiceReady ? '' : ' practice-banner-locked'}" data-action="open-practice"${practiceReady ? '' : ' disabled'}>
          <span class="cta-icon" aria-hidden="true">🎯</span>
          <span class="cta-copy"><strong>${t('Practice drills')}</strong><small>${practiceReady ? t('Timed games to build speed and confidence.') : t('Learn 2 notes to unlock timed drills.')}</small>${bestLine}</span>
          <span class="cta-arrow">›</span>
        </button>
        ${renderPlanCard(APP.instrumentId)}
        ${getStudentName() ? renderDigestCard(getStudentName()) : ''}
        <div class="map-unit-label">${t('Unit 1 · First Notes')}</div>
        <div class="map-path">${nodes}</div>
        ${instImported.length ? `
          <div class="map-unit-label">Imported</div>
          <div class="map-path">${importedNodes}</div>
        </div>
` : ''}
        <div class="import-section" style="margin-top:20px;text-align:center">
          <button class="btn btn-secondary" data-action="import-song">${t('+ Import Song')}</button>
          <input type="file" id="import-file-input" accept=".xml,.musicxml" style="display:none"/>
        </div>
        ${doneCount > 0 ? `<button class="btn btn-secondary game-launch-btn" data-action="open-game" style="margin-top:20px;width:100%">🎯 ${t('Sight Reading Challenge')}</button>` : ''}
      </div>
    </div>`;
}

// ── RENDER: LESSON SCREEN ───────────────────────────────────────────────────
function phasePercent(phase) {
  return { present: 20, quiz: 50, play: 78, complete: 100 }[phase] || 20;
}

function renderLessonScreen() {
  const inst = getInstrument(APP.instrumentId);
  const lesson = getLesson(APP.instrumentId, APP.lessonIndex);
  const isReview = isReviewLesson(lesson);

  const isSong = isSongLesson(lesson);

  // The mic belongs to the play phase alone. Whenever the lesson moves on, or
  // the screen is drawn for anything but play, the capture is released so the
  // browser's recording indicator never lingers.
  if (APP.phase !== 'play') {
    if (APP.recorder || APP.recordingUrl) cleanupRecording();
  }

  let body = '';
  if (isReview && APP.phase === 'present') {
    APP.phase = 'quiz';
  }
  if (isSong && APP.phase === 'present') {
    body = renderSongPresentPhase(inst, lesson);
  } else if (APP.phase === 'present') body = renderPresentPhase(inst, lesson);
  else if (APP.phase === 'quiz') body = renderQuizPhase(inst, lesson);
  else if (APP.phase === 'play') body = renderPlayPhase(inst, lesson);
  else if (APP.phase === 'complete') body = renderCompletePhase(inst, lesson);

  const showHeader = APP.phase !== 'complete';
  const header = showHeader ? `
      <div class="app-header">
        <button class="header-back" aria-label="${t('Back')}" data-action="exit-lesson">✕</button>
        <div class="header-progress" style="margin-left:0; flex:1;">
          <div class="progress-bar-track" style="flex:1; width:auto;"><div class="progress-bar-fill" style="width:${phasePercent(APP.phase)}%"></div></div>
        </div>
      </div>` : '';

  return `<div class="screen active lesson-screen">${header}${body}</div>`;
}

function renderPresentPhase(inst, lesson) {
  const fingeringSvg = Graphics.fingeringSVG(inst.fingeringType, lesson.fingeringState, inst.accentColor, 84, inst.splitHoles || [], lesson.splitHoleState || {});
  const staffSvg = Graphics.staffSVG({ pos: lesson.staffStep, accidental: lesson.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 96 });
  const transposeNote = inst.isTransposing && lesson.concertNote
    ? `<div class="note-description">${tFill('Sounds as concert {note} ({key} instrument).', { note: lesson.concertNote, key: inst.transposeSemitones === -9 ? 'E\u266d' : inst.transposeSemitones === -7 ? 'F' : 'B\u266d' })}</div>` : '';

  const mastery = getNoteMastery(APP.instrumentId, lesson.id);
  const masteryLevel = getMasteryLevel(mastery);
  const masteryColor = getMasteryColor(masteryLevel);
  const isReview = !!APP.progress[APP.instrumentId]?.completed[lesson.id];
  const reviewLabel = isReview ? `<div style="font-size:12px;font-weight:600;color:${masteryColor};text-transform:uppercase;letter-spacing:0.08em;margin-bottom:8px">${getMasteryLabel(masteryLevel)}</div>` : '';

  return `
    <div class="lesson-body">
      <div class="lesson-instruction">${isReview ? t('Review this note') : t('Meet your next note')}</div>
      ${reviewLabel}
      <div class="present-layout">
        <div class="present-diagram-wrap">
          <div class="present-diagram-label">${t('Fingering')}</div>
          <div class="present-diagram-svg">${fingeringSvg}</div>
        </div>
        <div class="present-notation-wrap">
          <div class="present-diagram-label">${t('On the staff')}</div>
          <div class="present-diagram-svg">${staffSvg}</div>
        </div>
      </div>
      <div class="note-name-block">
        <span class="note-name-big">${escapeHtml(t(lesson.noteName))}</span>
      </div>
      <div class="note-description">${escapeHtml(t(lesson.description))}</div>
      ${transposeNote}
      <div class="gap-md"></div>
      <div class="note-prompt">${escapeHtml(t(lesson.prompt))}</div>
      <div class="gap-lg"></div>
      <button class="btn-hear" data-action="hear-note"><span class="hear-icon">🔊</span> ${t('Hear it')}</button>
    </div>
    <div class="action-bar">
      <button class="btn btn-primary btn-wide" data-action="goto-quiz">Continue</button>
    </div>`;
}

// The practice-speed readout shared by the +/- buttons. Shows the percentage
// and the resulting song tempo so the student can see both.
function songSpeedLabelText(speed) {
  return Math.round(speed * 100) + '% (' + Math.round(100 * speed) + ' BPM)';
}
function renderSongSpeedControl(disabled) {
  return `
    <div class="song-speed-control">
      <button class="btn-speed" data-action="song-speed-down" aria-label="${t('Slower')}" ${disabled || APP.songSpeed <= SPEED_MIN ? 'disabled' : ''}>\u2212</button>
      <span class="song-speed-label">${songSpeedLabelText(APP.songSpeed)}</span>
      <button class="btn-speed" data-action="song-speed-up" aria-label="${t('Faster')}" ${disabled || APP.songSpeed >= SPEED_MAX ? 'disabled' : ''}>+</button>
    </div>`;
}
// Update only the label text in place (used while accompaniment is playing, so
// we don't tear down the live audio source with a full re-render).
function updateSongSpeedLabels() {
  const text = songSpeedLabelText(APP.songSpeed);
  document.querySelectorAll('.song-speed-label').forEach(lbl => { lbl.textContent = text; });
  document.querySelectorAll('[data-action="song-speed-down"]').forEach(b => { b.disabled = APP.songSpeed <= SPEED_MIN; });
  document.querySelectorAll('[data-action="song-speed-up"]').forEach(b => { b.disabled = APP.songSpeed >= SPEED_MAX; });
}

function renderSongPresentPhase(inst, lesson) {
  const totalNotes = lesson.noteIds.length;
  APP.songNoteIndex = Math.min(Math.max(APP.songNoteIndex, 0), totalNotes - 1);
  const note = getResolvedSongNote(APP.instrumentId, lesson);
  const currentNum = APP.songNoteIndex + 1;
  const isFirst = APP.songNoteIndex === 0;
  const isLast = APP.songNoteIndex >= totalNotes - 1;
  const playback = APP.songPlayback || { active: false, finished: false };

  const fingeringSvg = Graphics.fingeringSVG(inst.fingeringType, note.fingeringState, inst.accentColor, 84, inst.splitHoles || [], note.splitHoleState || {});
  const staffSvg = Graphics.staffSVG({ pos: note.staffStep, accidental: note.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 96, showClef: false });

  const melodyNotes = [];
  let highlightIndex = -1;
  const durMap = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25 };
  const songDurations = Array.isArray(lesson.durations) ? lesson.durations : [];
  lesson.noteIds.forEach((id, i) => {
    const n = findLessonById(APP.instrumentId, id);
    if (!n || typeof n.staffStep !== 'number') return;
    if (i === APP.songNoteIndex) highlightIndex = melodyNotes.length;
    const d = songDurations[i];
    const duration = typeof d === 'number' ? d : (durMap[d] || 1);
    melodyNotes.push({ pos: n.staffStep, accidental: n.accidental, duration });
  });
  const melodySvg = melodyNotes.length
    ? Graphics.melodySVG({ notes: melodyNotes, highlightIndex, clef: inst.clef, accentColor: inst.accentColor, width: 320, timeSig: lesson.timeSig, keySig: lesson.keySig || 0, bpm: lesson.bpm || 100, pickup: lesson.pickup, gaps: lesson.gaps || [] })
    : '';

  const playLabel = playback.finished ? '\u21BB ' + t('Replay') : '\u25B6 ' + t('Play whole melody');
  const playAction = playback.finished ? 'song-replay' : 'song-play';

  return `
    <div class="lesson-body">
      <div class="lesson-instruction">${escapeHtml(t(lesson.noteName))}</div>
      <div style="font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:16px">${t('Note')} ${currentNum} ${t('of')} ${totalNotes}</div>
      ${melodySvg ? `<div class="song-melody-wrap">
        <div class="present-diagram-label">${t('Sheet music')}</div>
        <div class="song-melody-svg" id="song-score-container">${melodySvg}</div>
      </div>` : ''}
      <div class="present-layout">
        <div class="present-diagram-wrap">
          <div class="present-diagram-label">${t('Fingering')}</div>
          <div class="present-diagram-svg">${fingeringSvg}</div>
        </div>
        <div class="present-notation-wrap">
          <div class="present-diagram-label">${t('On the staff')}</div>
          <div class="present-diagram-svg">${staffSvg}</div>
        </div>
      </div>
      <div class="note-name-block">
        <span class="note-name-big">${escapeHtml(t(note.noteName))}</span>
      </div>
      <div class="gap-md"></div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button class="btn btn-secondary" data-action="song-prev" ${isFirst ? 'disabled' : ''}>\u2039 ${t('Prev')}</button>
        <button class="btn-hear" data-action="hear-note"><span class="hear-icon">\u{1F50A}</span> ${t('Play note')}</button>
        <button class="btn btn-secondary" data-action="song-next" ${isLast ? 'disabled' : ''}>${t('Next')} \u203A</button>
      </div>
      <div class="song-playback-controls">
        <button class="btn btn-secondary" data-action="${playAction}" ${playback.active ? 'disabled' : ''}>${playLabel}</button>
        ${renderSongSpeedControl(playback.active)}
      </div>
    </div>
    <div class="action-bar">
      <button class="btn btn-primary btn-wide" data-action="goto-quiz">${t('Continue to quiz')}</button>
    </div>`;
}

function buildQuizOptions(inst, lesson, forcedType) {
  const completedCount = getLearnedNotes(APP.instrumentId).length;
  const alreadyCompleted = !!getInstrumentProgress(APP.instrumentId).completed[lesson.id];

  const availableTypes = [QUIZ_TYPES.FINGERING_TO_NOTE];
  if (completedCount >= 1) availableTypes.push(QUIZ_TYPES.NOTE_TO_FINGERING);
  if (completedCount >= 2) availableTypes.push(QUIZ_TYPES.STAFF_TO_NOTE);
  if (completedCount >= 3) availableTypes.push(QUIZ_TYPES.NOTE_TO_STAFF);

  const quizType = forcedType
    ? forcedType
    : alreadyCompleted
      ? availableTypes[Math.floor(Math.random() * availableTypes.length)]
      : QUIZ_TYPES.FINGERING_TO_NOTE;

  // Draw distractors from learned notes for spaced repetition;
  // fall back to all lessons if not enough learned notes exist.
  const learned = getLearnedNotes(APP.instrumentId).filter(l => l.id !== lesson.id);
  const pool = learned.length >= 2
    ? learned
    : inst.lessons.filter(l => l.id !== lesson.id);
  const distractors = shuffle(pool).slice(0, 2);

  return {
    quizType,
    prompt: lesson,
    options: shuffle([lesson, ...distractors]),
    correctId: lesson.id,
    answeredCorrectly: false,
    wrongIds: [],
  };
}

function buildSongQuizOptions(inst, song) {
  const uniqueNoteIds = [...new Set(song.noteIds)];
  const randomId = uniqueNoteIds[Math.floor(Math.random() * uniqueNoteIds.length)];
  const noteLesson = findLessonById(APP.instrumentId, randomId);
  return buildQuizOptions(inst, noteLesson);
}

// A mixed 3-question set per note lesson: the new note plus previously learned
// notes, rotating through question types the student has unlocked.
function buildNoteQuizQueue(inst, lesson) {
  const learned = getLearnedNotes(APP.instrumentId);
  const alreadyCompleted = learned.some(l => l.id === lesson.id);
  // Distinct notes that can be asked without repeating: the prior notes, plus
  // the new note if it has not been completed yet.
  const available = alreadyCompleted ? learned.length : learned.length + 1;
  const count = Math.min(3, available);

  const others = shuffle(learned.filter(l => l.id !== lesson.id)).slice(0, count - 1);
  const prompts = shuffle([lesson, ...others]);

  const completedCount = learned.length;
  const types = [QUIZ_TYPES.FINGERING_TO_NOTE];
  if (completedCount >= 1) types.push(QUIZ_TYPES.NOTE_TO_FINGERING);
  if (completedCount >= 2) types.push(QUIZ_TYPES.STAFF_TO_NOTE);
  if (completedCount >= 3) types.push(QUIZ_TYPES.NOTE_TO_STAFF);

  return prompts.map((note, i) => buildQuizOptions(inst, note, types[i % types.length]));
}

function getQuizQuestionText(quizType) {
  switch (quizType) {
    case QUIZ_TYPES.FINGERING_TO_NOTE:  return t('Which note does this fingering play?');
    case QUIZ_TYPES.NOTE_TO_FINGERING:  return t('Which fingering plays this note?');
    case QUIZ_TYPES.STAFF_TO_NOTE:      return t('What note is on the staff?');
    case QUIZ_TYPES.NOTE_TO_STAFF:      return t('Which staff position matches this note?');
    default:                            return t('Which one is correct?');
  }
}

function renderQuizPhase(inst, lesson) {
  if (!APP.quiz) {
    if (isSongLesson(lesson)) {
      APP.quizQueue = [buildSongQuizOptions(inst, lesson)];
    } else if (!isReviewLesson(lesson)) {
      APP.quizQueue = buildNoteQuizQueue(inst, lesson);
    }
    APP.quizIndex = 0;
    APP.quiz = APP.quizQueue[0] || null;
  }
  const q = APP.quiz;
  const isReview = isReviewLesson(lesson);

  // Review / question-queue progress indicator
  let reviewProgress = '';
  if (isReview) {
    reviewProgress = `<div class="review-progress">${tFill('Note {current} of {total}', { current: APP.reviewIndex + 1, total: APP.reviewTotal })}</div>`;
  } else if (APP.quizQueue && APP.quizQueue.length > 1) {
    reviewProgress = `<div class="review-progress">${tFill('Question {n} of {total}', { n: APP.quizIndex + 1, total: APP.quizQueue.length })}</div>`;
  }

  // ── PROMPT ──
  let promptHtml = '';
  if (q.quizType === QUIZ_TYPES.FINGERING_TO_NOTE) {
    promptHtml = `<div class="quiz-prompt-svg">${Graphics.fingeringSVG(inst.fingeringType, q.prompt.fingeringState, inst.accentColor, 100, inst.splitHoles || [], (q.prompt && q.prompt.splitHoleState) || {})}</div>`;
  } else if (q.quizType === QUIZ_TYPES.NOTE_TO_FINGERING) {
    promptHtml = `<div class="quiz-prompt-note">${escapeHtml(t(q.prompt.noteName))}</div>`;
  } else if (q.quizType === QUIZ_TYPES.STAFF_TO_NOTE) {
    promptHtml = `<div class="quiz-prompt-svg">${Graphics.staffSVG({ pos: q.prompt.staffStep, accidental: q.prompt.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 100 })}</div>`;
  } else if (q.quizType === QUIZ_TYPES.NOTE_TO_STAFF) {
    promptHtml = `<div class="quiz-prompt-note">${escapeHtml(t(q.prompt.noteName))}</div>`;
  }

  // ── OPTIONS ──
  const optionsHtml = q.options.map(opt => {
    const isWrongTapped = q.wrongIds.includes(opt.id);
    const isCorrectShown = q.answeredCorrectly && opt.id === q.correctId;
    const isDimmed = (q.answeredCorrectly && opt.id !== q.correctId) || (isWrongTapped && !isCorrectShown);
    let cls = 'quiz-option';
    if (isCorrectShown) cls += ' selected-correct';
    if (isWrongTapped) cls += ' selected-wrong';
    if (isDimmed) cls += ' dimmed';

    let content = '';
    if (q.quizType === QUIZ_TYPES.FINGERING_TO_NOTE) {
      cls += ' text-only';
      content = `<div class="quiz-option-note">${escapeHtml(t(opt.noteName))}</div>`;
    } else if (q.quizType === QUIZ_TYPES.NOTE_TO_FINGERING) {
      content = `<div class="quiz-option-svg">${Graphics.fingeringSVG(inst.fingeringType, opt.fingeringState, inst.accentColor, 72, inst.splitHoles || [], opt.splitHoleState || {})}</div>`;
    } else if (q.quizType === QUIZ_TYPES.STAFF_TO_NOTE) {
      cls += ' text-only';
      content = `<div class="quiz-option-note">${escapeHtml(t(opt.noteName))}</div>`;
    } else if (q.quizType === QUIZ_TYPES.NOTE_TO_STAFF) {
      content = `<div class="quiz-option-svg">${Graphics.staffSVG({ pos: opt.staffStep, accidental: opt.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 72 })}</div>`;
    }

    return `<div class="${cls}" data-action="quiz-answer" data-id="${opt.id}">${content}</div>`;
  }).join('');

  const feedback = q.answeredCorrectly
    ? `<div class="quiz-feedback correct visible">${t('Nice work!')}</div>`
    : (q.wrongIds.length > 0 ? `<div class="quiz-feedback wrong visible">${t('Not quite — try again.')}</div>` : `<div class="quiz-feedback"></div>`);

  const btnLabel = isReview
    ? (APP.reviewIndex >= APP.reviewTotal - 1 ? t('See summary') : t('Next note'))
    : (APP.quizQueue && APP.quizIndex < APP.quizQueue.length - 1 ? t('Next question') : t('Continue'));

  return `
    <div class="lesson-body">
      ${reviewProgress}
      <div class="lesson-instruction">${getQuizQuestionText(q.quizType)}</div>
      <div class="quiz-prompt">${promptHtml}</div>
      <div class="quiz-options">${optionsHtml}</div>
      ${feedback}
    </div>
    <div class="action-bar">
      <button class="btn btn-primary btn-wide" data-action="goto-play" ${q.answeredCorrectly ? '' : 'disabled'}>${btnLabel}</button>
    </div>`;
}

function renderRecordPanel(lesson) {
  if (!canRecord()) return '';
  const recording = !!APP.recorder;
  let controls;
  let status;
  if (recording) {
    controls = `<button class="btn btn-secondary btn-wide" data-action="record-toggle">⏹ ${t('Stop recording')}</button>`;
    status = 'Recording — play now, then tap Stop.';
  } else if (APP.recordingUrl) {
    controls = `
      <div class="record-actions">
        <button class="btn btn-secondary" data-action="play-recording">▶ ${t('My take')}</button>
        <button class="btn-hear" data-action="hear-note"><span class="hear-icon">🔊</span> Model</button>
        <button class="btn btn-ghost" data-action="record-toggle">${t('Re-record')}</button>
      </div>
      <button class="btn-ghost" data-action="discard-recording">${t('Delete recording')}</button>`;
    status = t('Listen back, then compare with the model.');
  } else {
    controls = `
      <button class="btn btn-secondary btn-wide" data-action="record-toggle">⏺ ${t('Record yourself')}</button>
      <button class="btn-hear" data-action="hear-note"><span class="hear-icon">🔊</span> ${t('Hear the model')}</button>`;
    status = t('Record yourself and compare with the model.');
  }
  return `
    <div class="record-panel">
      <div class="record-status" id="record-status">${status}</div>
      <div class="record-controls">${controls}</div>
    </div>`;
}

function renderPlayPhase(inst, lesson) {
  const fingeringSvg = Graphics.fingeringSVG(inst.fingeringType, lesson.fingeringState, inst.accentColor, 120, inst.splitHoles || [], lesson.splitHoleState || {});
  const cells = [1, 2, 3, 4].map(n => `<div class="beat-cell count-in" data-beat="${n}"><span class="beat-num">${n}</span></div>`).join('');
  const playCell = `<div class="beat-cell" data-beat="play">♪</div>`;
  const metActive = APP.metronome ? APP.metronome.running : false;
  const metBpm = APP.metronome ? APP.metronome.bpm : 80;
  const metCls = metActive ? 'btn btn-secondary met-active' : 'btn btn-secondary';

  return `
    <div class="lesson-body">
      <div class="lesson-instruction">${t('Play it on your instrument')}</div>
      <div class="play-layout">
        <div class="play-diagram-large">
          ${fingeringSvg}
          <span class="play-note-label">${escapeHtml(t(lesson.noteName))}</span>
        </div>
        <div class="beat-grid">${cells}${playCell}</div>
        <div class="play-status" id="play-status">${t('Tap Start, then play along on the count.')}</div>
        <button class="btn btn-secondary" data-action="play-start" id="play-start-btn">${t('▶ Start count-in')}</button>
        ${renderRecordPanel(lesson)}
      </div>
      <div class="metronome-controls">
        <button class="${metCls}" data-action="toggle-metronome">${metActive ? '⏹' : '🎵'} ${t('Metronome')}</button>
        <div class="bpm-control">
          <label class="bpm-label">${metBpm} BPM</label>
          <input type="range" class="bpm-slider" data-action="set-bpm" min="40" max="200" value="${metBpm}" step="1" />
        </div>
      </div>
    </div>
    <div class="action-bar">
      <button class="btn btn-success btn-wide" data-action="play-confirm" ${APP.play.hasPlayed ? '' : 'disabled'}>${t('I played it!')}</button>
    </div>`;
}

function renderCompletePhase(inst, lesson) {
  const stars = APP.lastStars || 3;
  const xp = APP.lastXp || 10;
  const starsHtml = '★'.repeat(stars) + '☆'.repeat(3 - stars);
  const isReview = isReviewLesson(lesson);

  const _recInst = getInstrument(APP.instrumentId);
  const _recProg = getInstrumentProgress(APP.instrumentId);
  const _recs = getRecommendedSongs(_recInst, _recProg, lesson.id);
  const _recHtml = _recs.length ? `
    <div class="song-rec">
      <div class="song-rec-title">${t('Try a song')}</div>
      <div class="song-rec-btns">
        ${_recs.map(({ lesson: s, index }) => `
          <button class="btn btn-secondary" data-action="open-lesson" data-index="${index}" style="padding:6px 12px;font-size:13px">\u{1F3B5} ${escapeHtml(t(s.noteName))}</button>`).join('')}
      </div>
    </div>` : '';

  if (isReview) {
    // Review summary: show each reviewed note's mastery
    const notesHtml = lesson.reviewLessonIds.map(id => {
      const note = findLessonById(APP.instrumentId, id);
      const count = getNoteMastery(APP.instrumentId, id);
      const level = getMasteryLevel(count);
      const color = getMasteryColor(level);
      return `
        <div class="review-note-row">
          <span class="review-note-name">${escapeHtml(t(note.noteName))}</span>
          <span class="review-note-badge" style="background:color-mix(in srgb, ${color} 18%, transparent);color:${color}">${getMasteryLabel(level)}</span>
        </div>`;
    }).join('');

    return `
      <div class="complete-layout">
        <div class="complete-stars">${starsHtml}</div>
        <div class="complete-xp">+${xp} XP</div>
        <div class="complete-title">${t('Review complete!')}</div>
        <div class="complete-sub">${tFill('{n} of {total} on first try', { n: APP.reviewCorrect, total: APP.reviewTotal })}</div>
        <div class="review-notes-list">${notesHtml}</div>
        ${_recHtml}
        <div class="gap-lg"></div>
        <button class="btn btn-primary btn-wide" data-action="finish-lesson">Continue</button>
      </div>`;
  }

  const mastery = getNoteMastery(APP.instrumentId, lesson.id);
  const masteryLevel = getMasteryLevel(mastery);
  const masteryColor = getMasteryColor(masteryLevel);
  const alreadyDone = !!APP.completedBefore;

  const messages = {
    new: t('You got the basics down!'),
    learning: t('Getting there — keep practicing!'),
    practiced: t('Solid understanding of this note.'),
    mastered: t('You really know this note well!'),
  };

  return `
    <div class="complete-layout">
      <div class="complete-stars">${starsHtml}</div>
      <div class="complete-xp">+${xp} XP</div>
      <div class="complete-title">${alreadyDone ? t('Review complete!') : t('Lesson complete!')}</div>
      <div class="complete-sub">${t(messages[masteryLevel])}</div>
      <div style="margin-top:8px;padding:6px 14px;border-radius:20px;background:color-mix(in srgb, ${masteryColor} 18%, transparent);color:${masteryColor};font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em">${getMasteryLabel(masteryLevel)} — ${mastery} ${t('correct')}</div>
      ${_recHtml}
      <div class="gap-lg"></div>
      <button class="btn btn-primary btn-wide" data-action="finish-lesson">Continue</button>
    </div>`;
}

// ── METRONOME ENGINE ────────────────────────────────────────────────────
const MIN_BPM = 30;
const MAX_BPM = 220;
const TIME_SIGNATURES = [2, 3, 4, 6];
const METRONOME_SUBDIVISIONS = [
  { value: 1, label: 'Beats' },
  { value: 2, label: '8ths' },
  { value: 3, label: 'Triplets' },
  { value: 4, label: '16ths' },
];
const TEMPO_PRESETS = [
  { bpm: 60, label: 'Largo' },
  { bpm: 80, label: 'Andante' },
  { bpm: 100, label: 'Moderato' },
  { bpm: 120, label: 'Allegro' },
  { bpm: 160, label: 'Presto' },
];
const METRONOME_SOUNDS = [
  { value: 'click', label: 'Click' },
  { value: 'wood', label: 'Wood' },
  { value: 'beep', label: 'Beep' },
];
const METRONOME_DEFAULT_VOLUME = 0.8;

function clampBpm(bpm) {
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));
}

function createMetronome(bpm = 80, beatsPerBar = 4) {
  return {
    bpm: clampBpm(bpm),
    beatsPerBar: beatsPerBar || 4,
    beat: -1,
    subTick: 0,
    subdivision: 1,
    countIn: false,
    countInLeft: 0,
    volume: METRONOME_DEFAULT_VOLUME,
    sound: 'click',
    running: false,
    timerId: null,
    taps: [],
  };
}
function bpmToTickMs(bpm, subdivision = 1) {
  const subs = Math.max(1, subdivision || 1);
  return Math.round(60000 / (clampBpm(bpm) * subs));
}
function bpmToIntervalMs(bpm) { return Math.round(60000 / clampBpm(bpm)); }
function advanceMetronome(metro) {
  const bpb = Math.max(1, metro.beatsPerBar || 4);
  metro.beat = (metro.beat + 1) % bpb;
  return { beat: metro.beat, accent: metro.beat === 0 };
}
function metronomeTick(metro) {
  const subs = Math.max(1, metro.subdivision || 1);
  if (metro.beat < 0 || metro.subTick >= subs - 1) {
    const { beat, accent } = advanceMetronome(metro);
    metro.subTick = 0;
    return { beat, sub: 0, isBeat: true, accent };
  }
  metro.subTick += 1;
  return { beat: metro.beat, sub: metro.subTick, isBeat: false, accent: false };
}
function updateMetronomeDots() {
  const m = APP.metronome;
  const wrap = document.getElementById('metronome-dots');
  if (!m || !wrap) return;
  const dots = [];
  for (let i = 0; i < (m.beatsPerBar || 4); i++) {
    dots.push(`<div class="metro-dot ${i === m.beat ? 'metro-dot-active' : ''} ${i === 0 ? 'metro-dot-downbeat' : ''}"></div>`);
  }
  wrap.innerHTML = dots.join('');
}

function metronomeClickOpts(metro, isSub = false) {
  const base = metro && typeof metro.volume === 'number' ? metro.volume : METRONOME_DEFAULT_VOLUME;
  return { volume: Math.max(0, Math.min(1, base * (isSub ? 0.7 : 1))), sound: (metro && metro.sound) || 'click' };
}

function tapTempo(taps) {
  if (taps.length < 2) return null;
  const recent = taps.slice(-6);
  const spans = [];
  for (let i = 1; i < recent.length; i++) spans.push(recent[i] - recent[i - 1]);
  const avg = spans.reduce((a, b) => a + b, 0) / spans.length;
  if (avg <= 0) return null;
  return clampBpm(60000 / avg);
}

function startMetronomeTicker() {
  const m = APP.metronome;
  if (!m) return;
  clearTimeout(m.timerId);
  let inCountIn = m.countInLeft > 0;
  const step = () => {
    if (!m.running) return;
    let delay;
    if (inCountIn) {
      const { accent } = advanceMetronome(m);
      AudioEngine.playClick(accent, 0, metronomeClickOpts(m));
      m.countInLeft -= 1;
      if (m.countInLeft <= 0) { inCountIn = false; m.beat = -1; m.subTick = 0; }
      updateMetronomeDots();
      delay = bpmToIntervalMs(m.bpm);
    } else {
      const tick = metronomeTick(m);
      AudioEngine.playClick(tick.accent, 0, metronomeClickOpts(m, !tick.isBeat));
      updateMetronomeDots();
      delay = bpmToTickMs(m.bpm, m.subdivision);
    }
    m.timerId = setTimeout(step, delay);
  };
  step();
}
function startMetronome() {
  if (!APP.metronome) APP.metronome = createMetronome(80, 4);
  AudioEngine.unlock();
  APP.metronome.beat = -1;
  APP.metronome.subTick = 0;
  APP.metronome.countInLeft = APP.metronome.countIn ? APP.metronome.beatsPerBar : 0;
  APP.metronome.running = true;
  APP.metronome.taps = [];
  startMetronomeTicker();
  renderToolWidget();
  updateMetronomeDots();
}
function stopMetronome() {
  const m = APP.metronome;
  if (!m) return;
  clearTimeout(m.timerId);
  m.timerId = null;
  m.running = false;
  m.beat = -1;
  m.subTick = 0;
  m.countInLeft = 0;
}

// ── SIGHT-READING GAME ──────────────────────────────────────────────────
function renderGameScreen() {
  const state = APP.game || {};
  const score = state.score || 0;
  const total = state.total || 0;
  const timeLeft = state.timeLeft ?? 30;
  const current = state.currentNote;

  let noteDisplay = '';
  if (current && state.showingResult === undefined) {
    const inst = getInstrument(APP.instrumentId);
    const staffSvg = Graphics.staffSVG({ pos: current.staffStep, accidental: current.accidental, clef: inst.clef, accentColor: inst.accentColor, width: 100 });
    noteDisplay = `<div class="game-staff">${staffSvg}</div>`;
  } else if (current && state.showingResult !== undefined) {
    noteDisplay = `<div class="game-result">${state.showingResult ? '✓' : '✗'} ${t(current.noteName)}</div>`;
  }

  const options = (state.choices || []).map(c => {
    return `<button class="btn game-option-btn" data-action="game-answer" data-note="${c}">${t(c)}</button>`;
  }).join('');

  const progressHtml = `<div class="game-progress">${score}/${total}</div>`;
  const timerHtml = `<div class="game-timer">${timeLeft}s</div>`;

  return `
    <div class="screen active game-screen">
      <div class="game-header">
        <span class="game-title">${t('Sight Reading')}</span>
        ${timerHtml}
      </div>
      <div class="game-body">
        <div class="game-score-bar">${progressHtml}</div>
        ${noteDisplay}
        <div class="game-options">${options}</div>
      </div>
      ${timeLeft <= 0 ? `
        <div class="game-over">
          <div class="game-over-score">${score} / ${total}</div>
          <div class="game-over-pct">${total ? Math.round(score/total*100) : 0}%</div>
          <button class="btn btn-primary" data-action="game-replay">${t('Play again')}</button>
          <button class="btn btn-secondary" data-action="close-game">${t('Back')}</button>
        </div>
      ` : ''}
    </div>`;
}

function initGame() {
  const inst = getInstrument(APP.instrumentId);
  const learned = getLearnedNotes(APP.instrumentId);
  const pool = learned.length >= 4 ? learned : inst.lessons.filter(l => !isReviewLesson(l) && !isSongLesson(l));
  const GAME_DURATION = 30;
  APP.game = {
    score: 0,
    total: 0,
    timeLeft: GAME_DURATION,
    currentNote: null,
    choices: [],
    showingResult: undefined,
    pool: shuffle(pool),
    poolIndex: 0,
    timer: null,
  };
  nextGameNote();
  startGameTimer();
}

function startGameTimer() {
  if (APP.game.timer) clearInterval(APP.game.timer);
  APP.game.timer = setInterval(() => {
    APP.game.timeLeft--;
    if (APP.game.timeLeft <= 0) {
      clearInterval(APP.game.timer);
      APP.game.timer = null;
      APP.game.timeLeft = 0;
    }
    if (APP.screen === 'game') {
      const app = document.getElementById('app');
      if (app) app.innerHTML = renderGameScreen();
    }
  }, 1000);
}

function nextGameNote() {
  const game = APP.game;
  if (!game || game.timeLeft <= 0) return;
  const note = game.pool[game.poolIndex % game.pool.length];
  game.poolIndex++;

  const allNoteNames = game.pool.map(n => n.noteName);
  const uniqueNames = [...new Set(allNoteNames)];
  const correctName = note.noteName;
  const distractors = shuffle(uniqueNames.filter(n => n !== correctName)).slice(0, 3);
  const choices = shuffle([correctName, ...distractors]);

  game.currentNote = note;
  game.choices = choices;
  game.showingResult = undefined;
}

// ── MASTER RENDER ───────────────────────────────────────────────────────
function renderToolWidget() {
  const host = document.getElementById('tool-widget');
  if (!host) return;
  const open = !!APP.toolsOpen;
  const tab = APP.toolTab === 'tuner' ? 'tuner' : 'metronome';
  const body = tab === 'tuner' ? renderTunerPanel() : renderMetronomePanel();
  host.innerHTML = `
    <div class="tool-panel${open ? ' open' : ''}" role="dialog" aria-label="Metronome and tuner" aria-hidden="${open ? 'false' : 'true'}">
      <div class="tool-panel-head">
        <div class="tool-tabs">
          <button class="tool-tab${tab === 'metronome' ? ' active' : ''}" data-action="tools-tab" data-tab="metronome">${t('Metronome')}</button>
          <button class="tool-tab${tab === 'tuner' ? ' active' : ''}" data-action="tools-tab" data-tab="tuner">${t('Tuner')}</button>
        </div>
        <button class="tool-close" data-action="close-tools" aria-label="Close">✕</button>
      </div>
      <div class="tool-panel-body">${body}</div>
    </div>
    <button class="tool-fab${open ? ' active' : ''}" data-action="toggle-tools" aria-label="Metronome / tuner" title="Metronome / Tuner" aria-expanded="${open ? 'true' : 'false'}">
      <span class="tool-fab-icon">🎵</span>
    </button>`;
}

function renderMetronomePanel() {
  if (!APP.metronome) APP.metronome = createMetronome();
  const m = APP.metronome;
  const dots = [];
  for (let i = 0; i < m.beatsPerBar; i++) {
    dots.push(`<div class="metro-dot ${i === m.beat ? 'metro-dot-active' : ''} ${i === 0 ? 'metro-dot-downbeat' : ''}"></div>`);
  }
  const presetOpts = TEMPO_PRESETS.map(p =>
    `<option value="${p.bpm}"${m.bpm === p.bpm ? ' selected' : ''}>${p.label} · ${p.bpm}</option>`
  ).join('');
  const timeOpts = TIME_SIGNATURES.map(t =>
    `<option value="${t}"${m.beatsPerBar === t ? ' selected' : ''}>${t}/4</option>`
  ).join('');
  const subOpts = METRONOME_SUBDIVISIONS.map(s =>
    `<option value="${s.value}"${(m.subdivision || 1) === s.value ? ' selected' : ''}>${t(s.label)}</option>`
  ).join('');
  const soundOpts = METRONOME_SOUNDS.map(s =>
    `<option value="${s.value}"${(m.sound || 'click') === s.value ? ' selected' : ''}>${t(s.label)}</option>`
  ).join('');
  const vol = Math.round((typeof m.volume === 'number' ? m.volume : METRONOME_DEFAULT_VOLUME) * 100);
  return `
    <div class="tool-metro">
      <div class="metro-dots" id="metronome-dots">${dots.join('')}</div>
      <div class="tool-bpm">
        <button class="tool-step" data-action="metronome-bpm" data-delta="-1" aria-label="${t('Slower')}">−</button>
        <div class="tool-bpm-value"><span id="metronome-bpm">${m.bpm}</span><small>BPM</small></div>
        <button class="tool-step" data-action="metronome-bpm" data-delta="1" aria-label="${t('Faster')}">+</button>
      </div>
      <div class="tool-row">
        <select id="tool-preset" class="tool-select" aria-label="${t('Tempo preset')}"><option value="">${t('Preset…')}</option>${presetOpts}</select>
        <select id="tool-timesig" class="tool-select" aria-label="${t('Time signature')}">${timeOpts}</select>
      </div>
      <div class="tool-row">
        <select id="tool-subdivision" class="tool-select" aria-label="${t('Subdivision')}">${subOpts}</select>
        <select id="tool-sound" class="tool-select" aria-label="${t('Click sound')}">${soundOpts}</select>
      </div>
      <div class="tool-row tool-row-between">
        <button class="tool-pill${m.countIn ? ' active' : ''}" data-action="metronome-countin" role="switch" aria-checked="${m.countIn ? 'true' : 'false'}">${t('Count-in')}</button>
        <input type="range" id="metronome-volume" class="tool-volume" min="0" max="100" step="5" value="${vol}" aria-label="${t('Metronome volume')}" />
      </div>
      <div class="tool-actions">
        <button class="btn btn-secondary" data-action="metronome-tap">${t('Tap')}</button>
        <button class="btn btn-primary tool-play" data-action="metronome-toggle" id="metronome-toggle">${m.running ? t('■ Stop') : t('▶ Start')}</button>
      </div>
    </div>`;
}

function render() {
  const app = document.getElementById('app');
  if (APP.screen === 'select') app.innerHTML = renderSelectScreen();
  else if (APP.screen === 'map') app.innerHTML = renderMapScreen();
  else if (APP.screen === 'ready') app.innerHTML = renderReadyScreen();
  else if (APP.screen === 'first-sound') app.innerHTML = renderFirstSoundScreen();
  else if (APP.screen === 'lookup') app.innerHTML = renderLookupScreen();
  else if (APP.screen === 'tutorial') app.innerHTML = renderTutorialScreen();
  else if (APP.screen === 'report') app.innerHTML = renderReportScreen();
  else if (APP.screen === 'digest') app.innerHTML = renderDigestScreen();
  else if (APP.screen === 'song-library') app.innerHTML = renderSongLibraryScreen(getInstrument(APP.instrumentId));
  else if (APP.screen === 'practice') app.innerHTML = renderPracticeScreen();
  else if (APP.screen === 'lesson') app.innerHTML = renderLessonScreen();
  else if (APP.screen === 'settings') app.innerHTML = renderSettingsScreen();
  else if (APP.screen === 'analytics') app.innerHTML = renderAnalyticsScreen();
  else if (APP.screen === 'game') app.innerHTML = renderGameScreen();
  if (typeof applyI18nToDOM === 'function') applyI18nToDOM();
  renderToolWidget();
  const _logoFixed = document.getElementById('app-logo-fixed');
  if (_logoFixed) {
    _logoFixed.style.display = (APP.screen === 'select' || APP.screen === 'map' || APP.screen === 'ready') ? 'none' : 'block';
    if (typeof _logoFixed.getAttribute === 'function' && _logoFixed.getAttribute('src') !== logoSrc()) {
      _logoFixed.setAttribute('src', logoSrc());
    }
  }
  if (APP.showReference) {
    const refHtml = renderReferenceOverlay();
    if (refHtml) app.insertAdjacentHTML('beforeend', refHtml);
    const overlay = document.getElementById('reference-overlay');
    if (overlay) overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        APP.showReference = false;
        render();
      }
    });
  }
}

// ── PLAY PHASE MIC GATE (note lessons only) ────────────────────────────
// After the count-in, listen for the target note. When the mic hears a
// sustained pitch within tolerance, enable "I played it!". If the mic is
// unavailable/denied, or the student cannot be heard, a "Continue anyway"
// fallback appears so nobody is stuck. Songs are exempt (self-reported).
const GATE_CENTS = 80;          // tolerance in cents
const GATE_FRAMES_NEEDED = 4;   // sustained frames to accept

function setGateStatus(msg, kind) {
  const status = document.getElementById('play-status');
  if (!status) return;
  status.textContent = msg;
  status.style.color = kind === 'ok' ? 'var(--success)' : kind === 'warn' ? 'var(--error)' : '';
}

function stopMicGate(restoreAudio = true) {
  APP._gateToken = (APP._gateToken || 0) + 1;
  if (APP._gateRAF) cancelAnimationFrame(APP._gateRAF);
  APP._gateRAF = null;
  if (APP._gateStream) { APP._gateStream.getTracks().forEach(tr => tr.stop()); APP._gateStream = null; }
  if (APP._gateCtx && APP._gateCtx.close) { try { APP._gateCtx.close().catch(() => {}); } catch(e) {} APP._gateCtx = null; }
  APP._gateAnalyser = null;
  if (restoreAudio) AudioEngine.restorePlayback();
}

function requestMicGateStream() {
  const token = APP._gateToken = (APP._gateToken || 0) + 1;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !Ctx) {
    return {token, promise: Promise.resolve(null)};
  }
  AudioEngine.prepareForCapture();
  return {
    token,
    promise: navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null)
  };
}

function startMicGate(lesson, micRequest) {
  if (micRequest && micRequest.token !== APP._gateToken) return;
  APP._gateState = 'listening';
  APP._gateFrames = 0;
  APP._gateStartedAt = Date.now();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !Ctx) {
    APP._gateState = 'unavailable';
    APP.play.micGate = 'unavailable';
    AudioEngine.restorePlayback();
    setGateStatus(t('Microphone not available — you can continue below.'), 'warn');
    renderMicGateArea();
    return;
  }
  micRequest = micRequest || requestMicGateStream();
  const gateToken = micRequest.token;
  AudioEngine.prepareForCapture();
  micRequest.promise.then(stream => {
    if (gateToken !== APP._gateToken || APP._gateState !== 'listening') {
      if (stream) stream.getTracks().forEach(tr => tr.stop());
      return;
    }
    if (!stream) {
      APP._gateState = 'unavailable';
      APP.play.micGate = 'unavailable';
      AudioEngine.restorePlayback();
      setGateStatus(t('Microphone unavailable — you can continue below.'), 'warn');
      renderMicGateArea();
      return;
    }
    APP._gateStream = stream;
    APP._gateCtx = new Ctx();
    if (APP._gateCtx.state === 'suspended' && typeof APP._gateCtx.resume === 'function') {
      APP._gateCtx.resume().catch(() => {});
    }
    const source = APP._gateCtx.createMediaStreamSource(stream);
    const analyser = APP._gateCtx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    APP._gateAnalyser = analyser;
    const buf = new Float32Array(analyser.fftSize);
    const targetFreq = lesson.freq;
    const loop = () => {
      if (APP._gateState !== 'listening') return;
      analyser.getFloatTimeDomainData(buf);
      const freq = detectPitch(buf, APP._gateCtx.sampleRate);
      const ms = Date.now() - APP._gateStartedAt;
      if (freq > 0 && targetFreq) {
        const cents = 1200 * Math.log2(freq / targetFreq);
        if (Math.abs(cents) <= GATE_CENTS) {
          APP._gateFrames++;
          if (APP._gateFrames >= GATE_FRAMES_NEEDED) {
            APP._gateState = 'heard';
            APP.play.hasPlayed = true;
            APP.play.micGate = 'heard';
            setGateStatus(t('Heard it! ✓'), 'ok');
            renderMicGateArea();
            stopMicGateKeepState();
            return;
          }
          setGateStatus(t('Playing…'), '');
        } else {
          APP._gateFrames = 0;
          setGateStatus(t('Listening…'), '');
        }
      } else {
        // No pitch (or below threshold): after 10s offer bypass.
        if (ms > 10000 && APP._gateState === 'listening') {
          APP._gateState = 'missed';
          APP.play.micGate = 'missed';
          setGateStatus(t('I didn’t hear that note — try again, or continue below.'), 'warn');
          renderMicGateArea();
        } else {
          setGateStatus(t('Listening…'), '');
        }
      }
      APP._gateRAF = requestAnimationFrame(loop);
    };
    APP._gateRAF = requestAnimationFrame(loop);
  });
}

function stopMicGateKeepState() {
  APP._gateToken = (APP._gateToken || 0) + 1;
  if (APP._gateRAF) cancelAnimationFrame(APP._gateRAF);
  APP._gateRAF = null;
  if (APP._gateStream) { APP._gateStream.getTracks().forEach(tr => tr.stop()); APP._gateStream = null; }
  if (APP._gateCtx && APP._gateCtx.close) { try { APP._gateCtx.close().catch(() => {}); } catch(e) {} APP._gateCtx = null; }
  APP._gateAnalyser = null;
  AudioEngine.restorePlayback();
}

function renderMicGateArea() {
  // Re-render only the confirm button + status without tearing down audio.
  const bar = document.querySelector('.action-bar');
  if (bar) {
    bar.innerHTML = `<button class="btn btn-success btn-wide" data-action="play-confirm" ${APP.play.hasPlayed ? '' : 'disabled'}>${t('I played it!')}</button>` +
      ((APP._gateState === 'unavailable' || APP._gateState === 'missed') && !APP.play.hasPlayed
        ? `<button class="btn btn-ghost btn-wide" data-action="play-confirm-anyway" style="margin-top:8px">${t('Continue anyway')}</button>`
        : '');
  }
}

// ── PLAY PHASE SEQUENCE ─────────────────────────────────────────────────
function runPlaySequence(inst, lesson, listenOnly, micRequest) {
  const btn = document.getElementById('play-start-btn');
  const status = document.getElementById('play-status');
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.textContent = '...';
  const beatMs = msPerBeatAt(80, APP.songSpeed); // 80 BPM base, scaled by practice speed
  const cells = document.querySelectorAll('.beat-cell');

  function clearActive() { cells.forEach(c => c.classList.remove('active')); }

  if (listenOnly) {
    // ── Listen phase: Preludio demonstrates the note ───────────────────
    status.textContent = t('Listen to how it sounds...');
    [1, 2, 3, 4].forEach((n, i) => {
      setTimeout(() => {
        clearActive();
        const cell = document.querySelector(`.beat-cell[data-beat="${n}"]`);
        if (cell) cell.classList.add('active');
        AudioEngine.playClick(n === 1);
      }, i * beatMs);
    });

    setTimeout(() => {
      clearActive();
      const playCell = document.querySelector('.beat-cell[data-beat="play"]');
      if (playCell) playCell.classList.add('active');
      AudioEngine.playInstrumentNote(lesson.freq, inst.fingeringType, 1.2);
      status.textContent = t('Listen...');
    }, 4 * beatMs);

    setTimeout(() => {
      clearActive();
      status.textContent = t('Now it\'s your turn. Ready?');
      btn.disabled = false;
      btn.textContent = t('▶ Yes, let\'s go!');
    }, 4 * beatMs + 1600);
  } else {
    // ── Your turn phase: user plays along ────────────────────────────
    status.textContent = t('Get ready...');
    [1, 2, 3, 4].forEach((n, i) => {
      setTimeout(() => {
        clearActive();
        const cell = document.querySelector(`.beat-cell[data-beat="${n}"]`);
        if (cell) cell.classList.add('active');
        AudioEngine.playClick(n === 1);
        status.textContent = `${n}...`;
      }, i * beatMs);
    });

    setTimeout(() => {
      clearActive();
      const playCell = document.querySelector('.beat-cell[data-beat="play"]');
      if (playCell) playCell.classList.add('active');
      status.textContent = t('Go!');
    }, 4 * beatMs);

    setTimeout(() => {
      clearActive();
      btn.disabled = false;
      btn.textContent = t('▶ Replay count-in');
      if (isSongLesson(lesson)) {
        // Songs stay self-reported (sequence gating is a later step).
        status.textContent = t('Great! Tap Start to try again, or confirm below.');
        APP.play.hasPlayed = true;
        renderMicGateArea();
      } else {
        status.textContent = t('Play it now — I’m listening…');
        startMicGate(lesson, micRequest);
      }
    }, 4 * beatMs + 1500);
  }
}

// ── SONG KARAOKE PLAYBACK ──────────────────────────────────────────────
function runSongPlayback(inst, lesson) {
  if (APP.songPlayback && APP.songPlayback.active) return;
  AudioEngine.unlock();
  const rawNotes = lesson.noteIds.map(id => findLessonById(APP.instrumentId, id));
  const durations = lesson.durations || [];
  const notes = rawNotes.map((n, i) => ({ ...n, dur: durations[i] || 'q' }));
  const filled = notes.map(n => n.dur !== 'h' && n.dur !== 'w');

  var accompData = lesson.accompaniment || null;
  // The song's own written tempo — the base the practice-speed multiplier scales.
  var baseBpm = accompData && accompData.bpm ? accompData.bpm : (lesson.bpm || 100);
  var spbMs = msPerBeatAt(baseBpm, APP.songSpeed); // ms per beat; count-in and notes share it
  // Piano accompaniment is now synthesized from the song's pianoChords data
  // (no audio file needed).
  var hasPianoChords = Array.isArray(lesson.pianoChords) && lesson.pianoChords.length > 0;
  var hasAccomp = hasPianoChords;

  APP.songPlayback = { active: true, index: -1, timer: null, finished: false, baseBpm: baseBpm };
  if (APP.songPlayback.timer) clearTimeout(APP.songPlayback.timer);

  const container = document.getElementById('song-score-container');
  const accentColor = inst.accentColor;

  // Stop any previous accompaniment
  if (APP.accompSource) {
    try { APP.accompSource.stop(); } catch(e) {}
    APP.accompSource = null;
  }

  function kickoff(accompBuffer) {
    var recordedBPM = accompData ? accompData.bpm : 100; // tempo of the audio file
    var currentBPM = baseBpm * APP.songSpeed;            // song tempo at current speed
    var rate = currentBPM / recordedBPM;                 // playbackRate to match both
    APP.songPlayback.recordedBPM = recordedBPM;
    var c = AudioEngine.getContext();

    // Pre-compute cumulative beat offsets so highlighting can use the
    // AudioContext clock directly — avoids setTimeout drift.
    var gaps = Array.isArray(lesson.gaps) ? lesson.gaps : [];
    var beatDurs = notes.map(function(n) {
      if (typeof n.dur === 'number') return n.dur;
      return n.dur === 'h' ? 2 : n.dur === 'w' ? 4 : n.dur === '8' ? 0.5 : 1;
    });
    var noteStarts = [];
    var cumBeats = [0];
    for (var ci = 0; ci < notes.length; ci++) {
      noteStarts.push(cumBeats[ci] + (gaps[ci] || 0));
      cumBeats.push(noteStarts[ci] + beatDurs[ci]);
    }

    function step(i) {
      if (i >= notes.length) {
        APP.songPlayback.active = false;
        APP.songPlayback.finished = true;
        if (APP.accompSource) { try { APP.accompSource.stop(); } catch(e) {} APP.accompSource = null; }
        if (APP._countInOverlay) { APP._countInOverlay.remove(); APP._countInOverlay = null; }
        render();
        return;
      }

      // Clear previous highlight
      if (container) {
        container.querySelectorAll('[data-note-index]').forEach(g => {
          const idx = parseInt(g.getAttribute('data-note-index'));
          const el = g.querySelector('ellipse');
          if (!el) return;
          if (filled[idx]) {
            el.setAttribute('fill', accentColor);
            el.setAttribute('stroke', accentColor);
          } else {
            el.setAttribute('fill', 'none');
            el.setAttribute('stroke', accentColor);
          }
        });
      }

      // Highlight current note
      if (container) {
        const g = container.querySelector(`[data-note-index="${i}"]`);
        if (g) {
          const ellipse = g.querySelector('ellipse');
          if (ellipse) {
            ellipse.setAttribute('fill', 'var(--gold)');
            ellipse.setAttribute('stroke', 'var(--gold)');
          }
          // Scroll to keep current note visible (SVG g.offsetLeft is 0, use getBBox)
          const svg = container.querySelector('svg');
          if (svg) {
            const bbox = g.getBBox();
            const scale = svg.getBoundingClientRect().width / svg.viewBox.animVal.width;
            const targetLeft = bbox.x * scale - container.offsetWidth * 0.3;
            container.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
          }
        }
      }

      // Don't play any synth sounds — the MP3 has everything
      const note = notes[i];

      // Schedule next note against the count-in's captured tempo, so the
      // highlight grid stays locked to the accompaniment for the whole take.
      if (i + 1 < notes.length) {
        var nextTime = audioStart + noteStarts[i + 1] * spbMs / 1000;
        var delay = (nextTime - c.currentTime) * 1000;
        APP.songPlayback.timer = setTimeout(function() { step(i + 1); }, Math.max(0, delay));
      } else {
        // Last note — let it ring for its full duration before ending
        var lastBeat = beatDurs[notes.length - 1];
        var lastMs = lastBeat * spbMs;
        APP.songPlayback.timer = setTimeout(function() {
          APP.songPlayback.active = false;
          APP.songPlayback.finished = true;
          if (APP.accompSource) { try { APP.accompSource.stop(); } catch(e) {} APP.accompSource = null; }
          if (APP._countInOverlay) { APP._countInOverlay.remove(); APP._countInOverlay = null; }
          render();
        }, lastMs + 200);
      }
    }

    // ── Count-in: 4 beats (visual + click), then accompaniment + step(0) ─
    var countInMs = 4 * spbMs;

    var overlay = null;
    if (container) {
      overlay = document.createElement('div');
      overlay.className = 'count-in-overlay';
      overlay.innerHTML =
        '<div class="count-in-beats">' +
          '<span data-ci="1">1</span>' +
          '<span data-ci="2">2</span>' +
          '<span data-ci="3">3</span>' +
          '<span data-ci="4">4</span>' +
        '</div>';
      container.parentNode.appendChild(overlay);
    }
    APP._countInOverlay = overlay;

    // Schedule accompaniment to start right after count-in. Piano chords are
    // synthesized from the song's pianoChords data (no audio file needed).
    var audioStart = c.currentTime + countInMs / 1000 + 0.05;
    // Schedule accompaniment to start right after count-in. Piano plays the
    // melody line plus a light Alberti bass (root-5th-3rd-5th) underneath.
    APP.accompNodes = [];
    if (hasPianoChords) {
      var chords = lesson.pianoChords;
      var nodes = APP.accompNodes;
      APP.accompSource = { stop: function() { nodes.forEach(function(n) { try { n.stop(); } catch (e) {} }); nodes.length = 0; } };
      var eighth = spbMs / 2 / 1000; // seconds per eighth note
      for (var ci = 0; ci < notes.length; ci++) {
        var chord = chords[ci] || chords[chords.length - 1];
        var freqs = AudioEngine.chordToFreqs(chord);
        var root = freqs[0];
        var third = freqs.length > 1 ? freqs[1] : root;
        var fifth = freqs.length > 2 ? freqs[2] : root;
        // Alberti pattern in a lower octave: root, 5th, 3rd, 5th
        var bassRoot = root / 2;
        var bassThird = third / 2;
        var bassFifth = fifth / 2;
        var pattern = [bassRoot, bassFifth, bassThird, bassFifth];

        var t = audioStart + noteStarts[ci] * spbMs / 1000;
        var dur = Math.max(beatDurs[ci] * spbMs / 1000, 0.2);
        var melodyFreq = notes[ci].freq;
        // Melody note (full piano tone, with reverb)
        var mh = AudioEngine.playPianoChord([melodyFreq], dur, t, 1.0, true);
        if (mh) nodes.push(mh);
        // Alberti bass: eighth-note broken chords, lighter and dry
        var numEighths = Math.max(1, Math.round(dur / eighth));
        for (var ei = 0; ei < numEighths; ei++) {
          var et = t + ei * eighth;
          var efreq = pattern[ei % 4];
          var eh = AudioEngine.playPianoChord([efreq], eighth * 0.85, et, 0.5, false);
          if (eh) nodes.push(eh);
        }
      }
    } else {
      APP.accompSource = null;
    }

    // Count-in: visual beats + metronome clicks (use captured spbMs)
    [1, 2, 3, 4].forEach(function(n, i) {
      setTimeout(function() {
        AudioEngine.playClick(n === 1);
        if (overlay) {
          var el = overlay.querySelector('[data-ci="' + n + '"]');
          if (el) el.classList.add('active');
        }
      }, i * spbMs);
    });

    // Start step + accompaniment after count-in
    APP.songPlayback.timer = setTimeout(function() {
      if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
      APP._countInOverlay = null;
      if (noteStarts[0] > 0) {
        APP.songPlayback.timer = setTimeout(function() { step(0); }, noteStarts[0] * spbMs);
      } else {
        step(0);
      }
    }, countInMs + 50);
  }

  kickoff(null);
}

function importSongFromMusicXML(xmlString, instrumentId) {
  const instId = instrumentId || APP.instrumentId;
  const doc = new DOMParser().parseFromString(xmlString, 'text/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) throw new Error('Invalid XML: ' + parseError.textContent);
  const partName = doc.querySelector('part-name');
  const title = partName ? partName.textContent.trim() : 'Imported Song';
  const divisionsEl = doc.querySelector('attributes divisions');
  const divisions = divisionsEl ? parseFloat(divisionsEl.textContent) || 1 : 1;

  const noteIds = [];
  const durations = [];
  const gaps = [];
  const unmatched = [];
  const measures = Array.from(doc.querySelectorAll('measure'));
  let timeSig = { num: 4, den: 4 };
  for (const measureEl of measures) {
    const timeEl = measureEl.querySelector('time');
    if (timeEl) {
      const beatsEl = timeEl.querySelector('beats');
      const typeEl = timeEl.querySelector('beat-type');
      const beats = beatsEl ? parseFloat(beatsEl.textContent) : 4;
      const type = typeEl ? parseFloat(typeEl.textContent) : 4;
      if (beats > 0) timeSig = { num: beats, den: type };
    }
    let beat = 0;
    let prevEnd = 0;
    const noteEls = Array.from(measureEl.querySelectorAll('note'));
    for (const noteEl of noteEls) {
      const isRest = !!noteEl.querySelector('rest');
      const isChord = !!noteEl.querySelector('chord');
      const durEl = noteEl.querySelector('duration');
      const beats = durEl ? (parseFloat(durEl.textContent) || divisions) / divisions : 1;
      const start = beat;
      if (!isRest && !isChord) {
        const step = noteEl.querySelector('pitch step');
        const octave = noteEl.querySelector('pitch octave');
        const alter = noteEl.querySelector('pitch alter');
        if (step && octave) {
          let nn = step.textContent;
          const oct = parseInt(octave.textContent, 10);
          if (alter) {
            const a = parseInt(alter.textContent, 10);
            if (a === -1) nn += 'b';
            else if (a === 1) nn += '#';
          }
          const lessonId = matchNoteToLesson(instId, nn, oct);
          if (!lessonId) {
            unmatched.push(nn + oct);
          } else {
            noteIds.push(lessonId);
            durations.push(beats);
            gaps.push(Math.max(0, start - prevEnd));
          }
          const tieStop = !!noteEl.querySelector('tie[type="stop"]') || !!noteEl.querySelector('tied[type="stop"]');
          if (tieStop && durations.length > 0) durations[durations.length - 1] += beats;
        }
      }
      beat += beats;
      prevEnd = beat;
    }
  }

  if (noteIds.length === 0) throw new Error('No playable notes found in MusicXML');
  const importedId = 'imported-' + Date.now();
  const song = { id: importedId, type: 'song', noteName: title, prerequisiteIds: [], noteIds, durations, gaps, timeSig, pickup: 0, prompt: '', description: 'Imported from MusicXML.' };
  const existing = JSON.parse(LS.getItem(IMPORTED_SONGS_KEY) || '{}');
  if (!existing[APP.instrumentId]) existing[APP.instrumentId] = [];
  existing[APP.instrumentId].push(song);
  LS.setItem(IMPORTED_SONGS_KEY, JSON.stringify(existing));
  return { song, unmatched };
}

// ── EVENT HANDLING ─────────────────────────────────────────────────────
function handleAction(action, el) {
  switch (action) {

    case 'select-instrument': {
      const id = el.dataset.id;
      const inst = getInstrument(id);
      if (!inst.available) { showToast(tFill('{name} is coming soon!', { name: t(inst.name) })); return; }
      APP.instrumentId = id;
      setSavedInstrument(id);
      APP.pickingInstrument = false;
      // First time on this instrument? Show the quick app tour before the map.
      if (!getTutorialSeen(id)) {
        APP.tutorialIndex = 0;
        APP.screen = 'tutorial';
      } else {
        APP.screen = 'map';
      }
      render();
      break;
    }

    case 'cancel-instrument-pick':
      APP.pickingInstrument = false;
      render();
      break;

    case 'switch-instrument':
      APP.pickingInstrument = true;
      render();
      break;

    case 'go-select':
      stopMetronome();
      stopTuner();
      stopMicGate();
      endSession();
      APP.screen = 'select';
      render();
      break;

    case 'open-lesson': {
      const idx = parseInt(el.dataset.index, 10);
      APP.lessonIndex = idx;
      const lesson = getLesson(APP.instrumentId, idx);
      APP.play = { running: false, hasPlayed: false, hasListened: false };
      APP.quizQueue = [];
      APP.quizIndex = 0;
      startSession();

      if (isSongLesson(lesson)) {
        APP.phase = 'present';
        APP.quiz = null;
        APP.songPlayback = { active: false, index: -1, timer: null, finished: false };
      } else if (isReviewLesson(lesson)) {
        const inst = getInstrument(APP.instrumentId);
        APP.phase = 'quiz';
        APP.reviewQueue = shuffle(lesson.reviewLessonIds);
        APP.reviewIndex = 0;
        APP.reviewCorrect = 0;
        APP.reviewTotal = lesson.reviewLessonIds.length;
        const firstNote = findLessonById(APP.instrumentId, APP.reviewQueue[0]);
        APP.quiz = buildQuizOptions(inst, firstNote);
      } else {
        APP.phase = 'present';
        APP.quiz = null;
      }

      APP.screen = 'lesson';
      render();
      break;
    }

    case 'open-practice':
      APP.sprint = null;
      startSession();
      APP.screen = 'practice';
      render();
      break;

    case 'close-practice':
      endSession();
      APP.sprint = null;
      APP.screen = 'map';
      render();
      break;

    case 'start-sprint':
      startSprint(el.dataset.mode);
      break;

    case 'sprint-answer': {
      const s = APP.sprint;
      if (!s || s.finished) return;
      const id = el.dataset.id;
      if (id === s.question.correctId) {
        recordSkill(APP.instrumentId, s.question.correctId, true);
        s.score++;
        s.question = buildSprintQuestion(APP.instrumentId, s.mode);
      } else {
        if (!s.question.wrongId) recordSkill(APP.instrumentId, s.question.correctId, false);
        s.question.wrongId = id;
      }
      render();
      break;
    }

    case 'sprint-again':
      startSprint(APP.sprint ? APP.sprint.mode : SPRINT_MODES.SIGHT);
      break;

    case 'exit-sprint':
      clearInterval(APP.sprintTimer);
      APP.sprintTimer = null;
      APP.sprint = null;
      evaluateBadges({ toast: true });
      render();
      break;

    case 'open-report':
      APP.screen = 'report';
      render();
      break;

    case 'close-report':
      APP.screen = 'select';
      render();
      break;

    case 'open-song-library': {
      if (!APP.instrumentId) {
        const saved = getSavedInstrument();
        if (saved) { APP.instrumentId = saved; setSavedInstrument(saved); }
      }
      APP.screen = 'song-library';
      render();
      break;
    }

    case 'close-song-library':
      APP.screen = 'select';
      render();
      break;

    case 'locked-song': {
      const idx = parseInt(el.dataset.index, 10);
      const inst = getInstrument(APP.instrumentId);
      const song = inst && inst.lessons[idx];
      if (song) {
        const prog = getInstrumentProgress(APP.instrumentId);
        const missing = getMissingPrereqNames(song, prog, APP.instrumentId);
        if (missing.length) showToast(tFill('Learn {notes} to unlock', { notes: missing.join(', ') }));
      }
      break;
    }

    case 'copy-report': {
      const text = formatReportText(buildPracticeReport(getStudentName()));
      copyText(text).then(ok => showToast(ok ? t('Report copied to clipboard.') : t('Copy failed \u2014 try Print instead.')));
      break;
    }

    case 'print-report':
      window.print();
      break;

    case 'open-digest':
      APP.screen = 'digest';
      APP.digestDismissed = false;
      if (APP.motivation) { APP.motivation.digestSeen = getWeekKey(); saveMotivation(); }
      render();
      break;

    case 'close-digest':
      APP.screen = 'select';
      if (APP.motivation) { APP.motivation.digestSeen = getWeekKey(); saveMotivation(); }
      render();
      break;

    case 'dismiss-digest':
      APP.digestDismissed = true;
      render();
      break;

    case 'set-weekly-goal': {
      const g = parseInt(el.dataset.goal, 10);
      if (g) setWeeklyGoalMinutes(g);
      render();
      break;
    }

    case 'copy-digest': {
      const text = formatDigestText(buildWeeklyDigest(getStudentName()));
      copyText(text).then(ok => showToast(ok ? t('Weekly recap copied.') : t('Copy failed \u2014 try Print instead.')));
      break;
    }

    case 'print-digest':
      window.print();
      break;

    case 'open-tutorial':
      APP.tutorialIndex = 0;
      APP.screen = 'tutorial';
      render();
      break;

    case 'tutorial-next': {
      const slides = buildTutorialSlides(getInstrument(APP.instrumentId));
      if (APP.tutorialIndex >= slides.length - 1) {
        markTutorialSeen(APP.instrumentId);
        APP.screen = 'map';
      } else {
        APP.tutorialIndex += 1;
      }
      render();
      break;
    }

    case 'tutorial-back':
      APP.tutorialIndex = Math.max((APP.tutorialIndex || 0) - 1, 0);
      render();
      break;

    case 'tutorial-finish':
      markTutorialSeen(APP.instrumentId);
      APP.screen = 'map';
      render();
      break;

    case 'open-lookup':
      APP.lookupReturn = APP.screen === 'lesson' ? 'map' : APP.screen;
      APP.screen = 'lookup';
      render();
      break;

    case 'close-lookup':
      APP.screen = APP.lookupReturn === 'practice' ? 'practice' : 'map';
      render();
      break;

    case 'lookup-select':
      APP.lookupId = el.dataset.id;
      render();
      break;

    case 'lookup-hear': {
      const inst = getInstrument(APP.instrumentId);
      const notes = getNoteLessons(APP.instrumentId);
      const note = notes.find(l => l.id === APP.lookupId) || notes[0];
      if (note) AudioEngine.playInstrumentNote(note.freq, inst.fingeringType, 1.1);
      break;
    }

    case 'plan-start': {
      const item = getTodayPlan(APP.instrumentId).items.find(i => i.id === el.dataset.item);
      if (!item) return;
      if (item.type === 'sprint') {
        if (typeof startSprint === 'function') startSprint(item.mode);
        else showToast(t('Practice drills are coming soon.'));
        break;
      }
      const idx = CURRICULUM[APP.instrumentId].lessons
        .indexOf(findLessonById(APP.instrumentId, item.targetId));
      if (idx < 0) return;
      handleAction('open-lesson', { dataset: { index: String(idx) } });
      break;
    }

    case 'open-first-sound':
      APP.screen = 'first-sound';
      render();
      break;

    case 'open-ready':
      APP.screen = 'ready';
      render();
      break;

    case 'close-ready':
      APP.screen = 'map';
      render();
      break;

    case 'ready-done': {
      const prog = getInstrumentProgress(APP.instrumentId);
      if (!prog.readySeen) {
        prog.readySeen = true;
        prog.xp += 10;
        saveProgress();
        showToast(readyText(READY_UI.xpAward));
      }
      APP.screen = 'map';
      render();
      break;
    }

    case 'close-first-sound':
      APP.screen = 'map';
      render();
      break;

    case 'first-sound-done':
      markFirstSoundSeen(APP.instrumentId);
      APP.screen = 'map';
      render();
      break;

    case 'first-sound-hear': {
      const inst = getInstrument(APP.instrumentId);
      const note = getNoteLessons(APP.instrumentId)[0];
      if (note) AudioEngine.playInstrumentNote(note.freq, inst.fingeringType, 1.2);
      break;
    }

    case 'locked-node':
      showToast(t('Finish the previous note first.'));
      break;

    case 'import-song': {
      document.getElementById('import-file-input').click();
      break;
    }
    case 'import-file-chosen': {
      // Handled by the change event listener below
      break;
    }
    case 'open-imported-song': {
      stopAudioPlayback();
      startSession();
      const idx = parseInt(el.dataset.importedIndex, 10);
      const allImported = JSON.parse(LS.getItem(IMPORTED_SONGS_KEY) || '{}');
      const songs = allImported[APP.instrumentId] || [];
      const song = songs[idx];
      if (!song) { showToast(t('Song not found.')); break; }
      APP.importedSong = song;
      APP.lessonIndex = -1;
      APP.phase = 'present';
      APP.songNoteIndex = 0;
      APP.quiz = null;
      APP.screen = 'lesson';
      render();
      break;
    }
    case 'delete-imported-song': {
      const idx = parseInt(el.dataset.importedIndex, 10);
      const allImported = JSON.parse(LS.getItem(IMPORTED_SONGS_KEY) || '{}');
      const songs = allImported[APP.instrumentId] || [];
      const removed = songs[idx];
      songs.splice(idx, 1);
      allImported[APP.instrumentId] = songs;
      LS.setItem(IMPORTED_SONGS_KEY, JSON.stringify(allImported));
      if (removed) {
        const prog = APP.progress[APP.instrumentId];
        if (prog && prog.completed) delete prog.completed[removed.id];
        if (prog && prog.mastery) delete prog.mastery[removed.id];
        saveProgress();
      }
      render();
      break;
    }

    case 'song-next': {
      APP.songNoteIndex = Math.min(APP.songNoteIndex + 1, getLesson(APP.instrumentId, APP.lessonIndex).noteIds.length - 1);
      render();
      break;
    }

    case 'song-prev': {
      APP.songNoteIndex = Math.max(APP.songNoteIndex - 1, 0);
      render();
      break;
    }

    case 'song-play':
    case 'song-replay':
    case 'play-melody': {
      AudioEngine.unlock();
      const inst = getInstrument(APP.instrumentId);
      const lesson = getLesson(APP.instrumentId, APP.lessonIndex);
      if (APP.songPlayback && APP.songPlayback.timer) clearTimeout(APP.songPlayback.timer);
      runSongPlayback(inst, lesson);
      break;
    }

    case 'song-speed-down':
    case 'song-speed-up': {
      const delta = action === 'song-speed-up' ? SPEED_STEP : -SPEED_STEP;
      APP.songSpeed = clampSpeed(APP.songSpeed + delta);
      setSavedSpeed(APP.songSpeed);
      // A live accompaniment retimes in place, keeping its pitch; otherwise the
      // readout is refreshed by a re-render.
      if (APP.accompSource && APP.accompSource.playbackRate && APP.songPlayback) {
        const ctx = AudioEngine.getContext();
        const recordedBPM = APP.songPlayback.recordedBPM || 100;
        const rate = (APP.songPlayback.baseBpm * APP.songSpeed) / recordedBPM;
        APP.accompSource.playbackRate.setValueAtTime(rate, ctx.currentTime);
        APP.accompSource.detune.setValueAtTime(-1200 * Math.log2(rate), ctx.currentTime);
        updateSongSpeedLabels();
      } else {
        render();
      }
      break;
    }

    case 'exit-lesson':
      stopMicGate();
      APP.reviewQueue = null;
      APP.reviewIndex = 0;
      APP.reviewCorrect = 0;
      APP.reviewTotal = 0;
      if (APP.songPlayback && APP.songPlayback.timer) clearTimeout(APP.songPlayback.timer);
      APP.songPlayback = null;
      if (APP._countInOverlay) { APP._countInOverlay.remove(); APP._countInOverlay = null; }
      if (APP.accompSource) { try { APP.accompSource.stop(); } catch(e) {} APP.accompSource = null; }
      APP.screen = 'map';
      render();
      break;

    case 'hear-note': {
      AudioEngine.unlock();
      const inst = getInstrument(APP.instrumentId);
      const lesson = getLesson(APP.instrumentId, APP.lessonIndex);
      if (isSongLesson(lesson)) {
        const note = getResolvedSongNote(APP.instrumentId, lesson);
        if (note && note.freq) AudioEngine.playInstrumentNote(note.freq, inst.fingeringType, 1.1);
      } else if (lesson && lesson.freq) {
        AudioEngine.playInstrumentNote(lesson.freq, inst.fingeringType, 1.1);
      }
      break;
    }

    case 'record-toggle':
      if (APP.recorder) stopRecording();
      else startRecording();
      break;

    case 'play-recording':
      playRecording();
      break;

    case 'discard-recording':
      cleanupRecording();
      render();
      break;

    case 'goto-quiz':
      APP.phase = 'quiz';
      APP.quiz = null;
      render();
      break;

    case 'quiz-answer': {
      const tappedId = el.dataset.id;
      const q = APP.quiz;
      if (q.answeredCorrectly || q.wrongIds.includes(tappedId)) return;
      if (tappedId === q.correctId) {
        q.answeredCorrectly = true;
        addNoteMastery(APP.instrumentId, q.correctId);
        recordSkill(APP.instrumentId, q.correctId, true);
      } else {
        q.wrongIds.push(tappedId);
        recordSkill(APP.instrumentId, q.correctId, false);
      }
      render();
      break;
    }

    case 'goto-play': {
      const lesson = getLesson(APP.instrumentId, APP.lessonIndex);
      // ── Song: track mastery and go to complete ────────────────────
      if (isSongLesson(lesson)) {
        const q = APP.quiz;
        const mistakes = q ? q.wrongIds.length : 0;
        const stars = mistakes === 0 ? 3 : (mistakes <= 2 ? 2 : 1);
        const xp = 10 + (stars * 5);
        APP.lastStars = stars;
        APP.lastXp = xp;
        recordLessonComplete(lesson.id, 'song', xp, stars);
        const prog = getInstrumentProgress(APP.instrumentId);
        const prevStars = prog.completed[lesson.id] ? prog.completed[lesson.id].stars : 0;
        APP.completedBefore = !!prog.completed[lesson.id];
        prog.completed[lesson.id] = { stars: Math.max(stars, prevStars) };
        prog.xp += xp;
        saveProgress();
        markPlanItemDone(APP.instrumentId, 'song', lesson.id);
        evaluateBadges({ toast: true });
        APP.phase = 'complete';
        render();
        return;
      }
      // ── Review session: advance to next note or show summary ──────
      if (isReviewLesson(lesson)) {
        const q = APP.quiz;
        if (q && q.wrongIds.length === 0) APP.reviewCorrect++;
        APP.reviewIndex++;
        if (APP.reviewIndex >= APP.reviewTotal) {
          const totalMistakes = APP.reviewTotal - APP.reviewCorrect;
          APP.lastStars = totalMistakes === 0 ? 3 : (totalMistakes <= 1 ? 2 : 1);
          APP.lastXp = 10 + (APP.lastStars * 5);
          recordLessonComplete(lesson.id, 'review', APP.lastXp, APP.lastStars);
          const prog = getInstrumentProgress(APP.instrumentId);
          const prevStars = prog.completed[lesson.id] ? prog.completed[lesson.id].stars : 0;
          prog.completed[lesson.id] = { stars: Math.max(APP.lastStars, prevStars) };
          prog.xp += APP.lastXp;
          saveProgress();
          APP.phase = 'complete';
        } else {
          const inst = getInstrument(APP.instrumentId);
          const nextNote = findLessonById(APP.instrumentId, APP.reviewQueue[APP.reviewIndex]);
          APP.quiz = buildQuizOptions(inst, nextNote);
          APP.phase = 'quiz';
        }
        render();
        return;
      }
      // ── Regular note lesson: step through the mixed quiz set ──────
      if (APP.quizQueue && APP.quizIndex < APP.quizQueue.length - 1) {
        APP.quizIndex++;
        APP.quiz = APP.quizQueue[APP.quizIndex];
        APP.phase = 'quiz';
        render();
        return;
      }
      APP.phase = 'play';
      APP.play = { running: false, hasPlayed: false, hasListened: false };
      render();
      break;
    }

    case 'play-start': {
      AudioEngine.unlock();
      const inst = getInstrument(APP.instrumentId);
      const lesson = getLesson(APP.instrumentId, APP.lessonIndex);
      const isFirstTime = !APP.play.hasListened;
      APP.play.hasListened = true;
      let micRequest = null;
      if (!isFirstTime && !isSongLesson(lesson)) {
        stopMicGate();
        micRequest = requestMicGateStream();
      }
      runPlaySequence(inst, lesson, isFirstTime, micRequest);
      break;
    }

    case 'play-confirm-anyway': {
      // Mic fallback: student played but wasn't heard (or no mic). Allow
      // progress, but keep the mic-gate state for analytics.
      APP.play.hasPlayed = true;
      APP.play.micGate = (APP._gateState || 'bypassed');
      // fall through to play-confirm
    }
    case 'play-confirm': {
      stopMicGate();
      cleanupRecording();
      const mistakes = (APP.quizQueue || []).reduce((sum, item) => sum + item.wrongIds.length, 0);
      const stars = mistakes === 0 ? 3 : (mistakes <= 2 ? 2 : 1);
      const xp = 10 + (stars * 5);
      APP.lastStars = stars;
      APP.lastXp = xp;

      const prog = getInstrumentProgress(APP.instrumentId);
      const lesson = getLesson(APP.instrumentId, APP.lessonIndex);
      recordLessonComplete(lesson.id, 'lesson', xp, stars);
      const prevStars = prog.completed[lesson.id] ? prog.completed[lesson.id].stars : 0;
      APP.completedBefore = !!prog.completed[lesson.id];
      prog.completed[lesson.id] = { stars: Math.max(stars, prevStars) };
      prog.xp += xp;
      saveProgress();
      markPlanItemDone(APP.instrumentId, 'note', lesson.id);
      evaluateBadges({ toast: true });

      APP.phase = 'complete';
      render();
      break;
    }

    case 'finish-lesson':
      cleanupRecording();
      if (APP.accompSource) { try { APP.accompSource.stop(); } catch(e) {} APP.accompSource = null; }
      APP.accompNodes = [];
      APP.reviewQueue = null;
      APP.reviewIndex = 0;
      APP.reviewCorrect = 0;
      APP.reviewTotal = 0;
      if (APP.songPlayback && APP.songPlayback.timer) clearTimeout(APP.songPlayback.timer);
      APP.songPlayback = null;
      APP.importedSong = null;
      APP.screen = 'map';
      render();
      break;

    // ── Settings ──────────────────────────────────────────────────────
    case 'set-lang': {
      setLang(el.dataset.lang);
      render();
      break;
    }
    case 'toggle-language': {
      const cur = getLang();
      const next = cur === 'en' ? 'pt' : cur === 'pt' ? 'fr' : 'en';
      setLang(next);
      break;
    }
    case 'toggle-theme':
      toggleTheme();
      render();
      break;
    case 'tuner-toggle':
      if (APP.tuner && APP.tuner.running) stopTuner(); else startTuner();
      render();
      break;
    case 'open-settings':
      APP.screen = 'settings';
      stopMetronome();
      render();
      break;

    case 'close-settings':
      APP.screen = 'select';
      render();
      break;

    // ── Analytics ──────────────────────────────────────────────────────
    case 'show-analytics':
      APP.screen = 'analytics';
      render();
      break;

    case 'close-analytics':
      APP.screen = 'select';
      render();
      break;

    case 'clear-analytics':
      if (!confirm(tx('Clear all analytics data?'))) return;
      LS.removeItem(ANALYTICS_KEY);
      showToast(t('Analytics cleared.'));
      APP.screen = 'select';
      render();
      break;

    case 'save-settings-name': {
      const input = document.getElementById('settings-name-input');
      if (input) {
        const newName = input.value.trim();
        if (newName) {
          setStudentName(newName);
          showToast(t('Name saved!'));
        }
      }
      break;
    }

    case 'reset-progress': {
      if (!confirm(tx('Are you sure? This will erase all progress for all instruments.'))) return;
      LS.removeItem(PROGRESS_KEY);
      APP.progress = {};
      showToast(t('Progress reset.'));
      APP.screen = 'select';
      render();
      break;
    }

    case 'edit-translations': {
      showTranslationEditor();
      break;
    }

    // ── Reference ─────────────────────────────────────────────────────
    case 'open-reference': {
      const idx = parseInt(el.dataset.index, 10);
      APP.referenceLessonIndex = idx;
      APP.showReference = true;
      render();
      break;
    }

    case 'close-reference':
      APP.showReference = false;
      render();
      break;

    // ── Metronome ─────────────────────────────────────────────────────
    case 'toggle-metronome':
    case 'metronome-toggle': {
      if (!APP.metronome) APP.metronome = createMetronome(80, 4);
      if (APP.metronome.running) {
        stopMetronome();
      } else {
        startMetronome();
      }
      render();
      break;
    }

    case 'toggle-tools': {
      APP.toolsOpen = !APP.toolsOpen;
      renderToolWidget();
      break;
    }
    case 'close-tools': {
      APP.toolsOpen = false;
      renderToolWidget();
      break;
    }
    case 'tools-tab': {
      APP.toolTab = el.dataset.tab || 'metronome';
      renderToolWidget();
      break;
    }
    case 'metronome-bpm': {
      if (!APP.metronome) APP.metronome = createMetronome();
      const m = APP.metronome;
      m.bpm = clampBpm(m.bpm + parseInt(el.dataset.delta, 10));
      if (m.running) startMetronomeTicker();
      renderToolWidget();
      break;
    }
    case 'metronome-tap': {
      if (!APP.metronome) APP.metronome = createMetronome();
      const m = APP.metronome;
      m.taps.push(Date.now());
      if (m.taps.length > 8) m.taps.shift();
      const bpm = tapTempo(m.taps);
      if (bpm) {
        m.bpm = bpm;
        if (m.running) startMetronomeTicker();
        renderToolWidget();
      }
      break;
    }
    case 'metronome-countin': {
      if (!APP.metronome) APP.metronome = createMetronome();
      const m = APP.metronome;
      m.countIn = !m.countIn;
      renderToolWidget();
      break;
    }

    case 'set-bpm': {
      const bpm = parseInt(el.value, 10);
      if (!APP.metronome) APP.metronome = createMetronome(80, 4);
      const wasOn = APP.metronome.running;
      APP.metronome.bpm = bpm;
      if (wasOn) {
        stopMetronome();
        startMetronome();
      }
      render();
      break;
    }

    // ── Sight-Reading Game ────────────────────────────────────────────
    case 'open-game':
      APP.screen = 'game';
      render();
      initGame();
      break;

    case 'close-game': {
      if (APP.game && APP.game.timer) clearInterval(APP.game.timer);
      APP.game = null;
      APP.screen = 'map';
      render();
      break;
    }

    case 'game-answer': {
      const game = APP.game;
      if (!game || game.showingResult !== undefined || game.timeLeft <= 0) return;
      const guess = el.dataset.note;
      const correct = guess === game.currentNote.noteName;
      game.total++;
      if (correct) game.score++;
      game.showingResult = correct;
      render();
      setTimeout(() => {
        if (APP.screen === 'game' && APP.game && APP.game.timeLeft > 0) {
          nextGameNote();
          render();
        }
      }, 700);
      break;
    }

    case 'game-replay': {
      if (APP.game && APP.game.timer) clearInterval(APP.game.timer);
      initGame();
      render();
      break;
    }
  }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.hasAttribute('disabled')) return;
  handleAction(el.dataset.action, el);
});

document.addEventListener('change', (e) => {
  const input = e.target;
  const m = APP.metronome;
  if (m && input && input.id === 'metronome-volume') {
    m.volume = Math.max(0, Math.min(1, Number(input.value) / 100));
    return;
  }
  if (m && input && input.id === 'tool-preset') {
    if (input.value) {
      m.bpm = clampBpm(parseInt(input.value, 10));
      if (m.running) startMetronomeTicker();
    }
    renderToolWidget();
    return;
  }
  if (m && input && input.id === 'tool-timesig') {
    m.beatsPerBar = parseInt(input.value, 10) || 4;
    m.beat = -1;
    m.subTick = 0;
    if (m.running) startMetronomeTicker();
    renderToolWidget();
    return;
  }
  if (m && input && input.id === 'tool-subdivision') {
    m.subdivision = parseInt(input.value, 10) || 1;
    m.subTick = 0;
    if (m.running) startMetronomeTicker();
    renderToolWidget();
    return;
  }
  if (m && input && input.id === 'tool-sound') {
    m.sound = input.value || 'click';
    if (m.running) AudioEngine.playClick(false, 0, metronomeClickOpts(m));
    renderToolWidget();
    return;
  }
  if (input && input.id === 'import-file-input') {
    if (!input.files || !input.files[0]) return;
    const file = input.files[0];
    const capturedInstrumentId = APP.instrumentId;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const { song, unmatched } = importSongFromMusicXML(reader.result, capturedInstrumentId);
        if (unmatched.length) {
          const ok = confirm(tFill('{n} notes in this song could not be matched to your instrument and will be skipped. Import anyway?', { n: unmatched.length }));
          if (!ok) return;
        }
        showToast(tFill('Imported "{name}"', { name: song.noteName }));
        render();
      } catch (err) {
        showToast(t('Import error: ') + err.message);
      }
    };
    reader.onerror = () => showToast(t('Error reading file.'));
    reader.readAsText(file);
    input.value = '';
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el || el.hasAttribute('disabled')) return;
  handleAction(el.dataset.action, el);
});

document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-action="set-bpm"]');
  if (!el) return;
  const bpm = parseInt(el.value, 10);
  const label = el.closest('.bpm-control')?.querySelector('.bpm-label');
  if (label) label.textContent = `${bpm} BPM`;
});


// ── TUNER (pitch detection) ─────────────────────────────────────────────
// ── MICROPHONE RECORDING ────────────────────────────────────────────────
// Records the student so they can compare their own sound against the model.
// Degrades gracefully: if the microphone or MediaRecorder API is unavailable,
// the record controls simply never render.
function canRecord() {
  return !!(typeof navigator !== 'undefined' && navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined');
}

function startRecording() {
  if (!canRecord() || APP.recorder) return;
  // One microphone stream at a time: the tuner stops before a take begins.
  stopTuner();
  AudioEngine.prepareForCapture();
  return navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    const chunks = [];
    const mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      AudioEngine.restorePlayback();
      if (APP.recordingUrl) URL.revokeObjectURL(APP.recordingUrl);
      const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      APP.recordingUrl = URL.createObjectURL(blob);
      APP.recorder = null;
      render();
    };
    mediaRecorder.start();
    APP.recorder = { mediaRecorder, stream };
    render();
  }).catch(() => {
    AudioEngine.restorePlayback();
    showToast(t('Microphone unavailable.'));
  });
}

function stopRecording() {
  const r = APP.recorder;
  if (r && r.mediaRecorder.state !== 'inactive') r.mediaRecorder.stop();
}

function playRecording() {
  if (!APP.recordingUrl) return;
  const audio = new Audio(APP.recordingUrl);
  audio.play().catch(() => showToast(t('Could not play the recording.')));
}

function cleanupRecording() {
  if (typeof stopMicGate === 'function') stopMicGate();
  if (APP.recorder) {
    try { stopRecording(); } catch (e) { /* ignore */ }
    APP.recorder = null;
  }
  if (APP.recordingUrl) {
    URL.revokeObjectURL(APP.recordingUrl);
    APP.recordingUrl = null;
  }
}

function detectPitch(buffer, sampleRate) {
  if (!buffer || buffer.length < 2 || !sampleRate) return -1;
  const size = buffer.length;
  let peak = 0, energy = 0;
  for (let i = 0; i < size; i++) {
    const v = buffer[i];
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
    energy += v * v;
  }
  if (peak < 0.02 || Math.sqrt(energy / size) < 0.01) return -1;
  const minLag = Math.max(2, Math.floor(sampleRate / 2000));
  const maxLag = Math.min(size - 2, Math.ceil(sampleRate / 60));
  if (maxLag <= minLag) return -1;
  const prefix = new Float64Array(size + 1);
  for (let i = 0; i < size; i++) prefix[i + 1] = prefix[i] + buffer[i] * buffer[i];
  const total = prefix[size];
  const nsdf = new Float32Array(maxLag + 1);
  let bestVal = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const denom = prefix[size - lag] + (total - prefix[lag]);
    let sum = 0;
    for (let i = 0; i < size - lag; i++) sum += buffer[i] * buffer[i + lag];
    const value = denom > 0 ? (2 * sum) / denom : 0;
    nsdf[lag] = value;
    if (value > bestVal) bestVal = value;
  }
  if (bestVal < 0.5) return -1;
  const threshold = bestVal * 0.9;
  let chosen = -1;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (nsdf[lag] >= nsdf[lag - 1] && nsdf[lag] > nsdf[lag + 1] && nsdf[lag] >= threshold) { chosen = lag; break; }
  }
  if (chosen < 0) return -1;
  const y0 = nsdf[chosen - 1], y1 = nsdf[chosen], y2 = nsdf[chosen + 1];
  const curve = y0 - 2 * y1 + y2;
  const shift = curve !== 0 ? (y0 - y2) / (2 * curve) : 0;
  const period = chosen + Math.max(-1, Math.min(1, shift));
  if (period <= 0) return -1;
  const freq = sampleRate / period;
  if (freq < 40 || freq > 2000) return -1;
  return freq;
}
function freqToNoteInfo(freq, noteLessons) {
  if (!freq || freq <= 0 || !noteLessons || !noteLessons.length) return null;
  let best = null;
  noteLessons.forEach(n => {
    if (!n.freq) return;
    const cents = 1200 * Math.log2(freq / n.freq);
    if (best === null || Math.abs(cents) < Math.abs(best.cents)) best = { note: n, cents };
  });
  // Reject detections that are more than half an octave away from any known
  // note (e.g. low-frequency hum or noise) so we don't show a misleading
  // "closest" note with thousands of cents of error.
  if (best && Math.abs(best.cents) > 600) return null;
  return best;
}
function getTunerNoteLessons() {
  const id = (typeof getSavedInstrument === 'function' && getSavedInstrument()) || (INSTRUMENT_ORDER && INSTRUMENT_ORDER[0]);
  const inst = id ? CURRICULUM[id] : null;
  if (!inst || !inst.lessons) return [];
  return inst.lessons.filter(l => !l.type || (l.type !== 'song' && l.type !== 'review'));
}
function stopTuner() {
  const tuner = APP.tuner;
  if (!tuner) return;
  if (tuner.frame) cancelAnimationFrame(tuner.frame);
  if (tuner.stream) tuner.stream.getTracks().forEach(tr => tr.stop());
  if (tuner.ctx && tuner.ctx.close) tuner.ctx.close().catch(() => {});
  tuner.running = false; tuner.frame = null; tuner.stream = null; tuner.ctx = null;
  AudioEngine.restorePlayback();
}
function startTuner() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { showToast(t('Microphone access is not available in this browser. Use the secure live site and allow microphone access.')); return; }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) { showToast(t('Audio analysis not supported here.')); return; }
  stopTuner();
  AudioEngine.prepareForCapture();
  APP.tuner = { running: true, freq: -1, ctx: null, stream: null, frame: null };
  const tuner = APP.tuner;
  navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    if (!APP.tuner || !APP.tuner.running) { stream.getTracks().forEach(tr => tr.stop()); return; }
    tuner.stream = stream;
    tuner.ctx = new Ctx();
    if (tuner.ctx.state === 'suspended' && typeof tuner.ctx.resume === 'function') {
      tuner.ctx.resume().catch(() => {});
    }
    const source = tuner.ctx.createMediaStreamSource(stream);
    const analyser = tuner.ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const loop = () => {
      if (!APP.tuner || !APP.tuner.running) return;
      analyser.getFloatTimeDomainData(buf);
      tuner.freq = detectPitch(buf, tuner.ctx.sampleRate);
      updateTunerReadout();
      APP.tuner.frame = requestAnimationFrame(loop);
    };
    loop();
  }).catch(err => {
    if (APP.tuner) APP.tuner.running = false;
    AudioEngine.restorePlayback();
    const name = err && err.name;
    if (name === 'TimeoutError') {
      mediaRequest.then(s => s.getTracks().forEach(tr => tr.stop())).catch(() => {});
      showToast(t('No microphone response — check permission and try again.'));
    } else if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      showToast(t('Microphone permission denied — allow it in your browser, then try again.'));
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      showToast(t('No microphone found — connect one and try again.'));
    } else {
      showToast(t('Microphone unavailable on this device.'));
    }
    render();
  });
}
function updateTunerReadout() {
  const tuner = APP.tuner;
  if (!tuner) return;
  const noteEl = document.getElementById('tuner-note');
  const centsEl = document.getElementById('tuner-cents');
  if (noteEl) {
    const detected = tuner.freq > 0 ? freqToNoteInfo(tuner.freq, getTunerNoteLessons()) : null;
    noteEl.textContent = detected ? t_noteName(detected.note) : '—';
  }
  if (centsEl) {
    const detected = tuner.freq > 0 ? freqToNoteInfo(tuner.freq, getTunerNoteLessons()) : null;
    centsEl.textContent = detected ? (detected.cents > 0 ? '+' + Math.round(detected.cents) + ' cents' : Math.round(detected.cents) + ' cents') : (tuner.running ? t('Listening…') : t('Press Tune'));
  }
}
function t_noteName(n) {
  const name = n.noteName || n.name || '?';
  if (typeof t === 'function') return t(name);
  return name;
}

// ── INIT ───────────────────────────────────────────────────────────────
initLang();
applyTheme(getTheme());
loadProgress();
loadMotivation();
if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') { navigator.storage.persist().catch(() => {}); }
if (!getStudentName()) showNamePrompt();
render();



// ── SERVICE WORKER UPDATE NOTIFICATION ──────────────────────────────────────
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (typeof showToast === 'function') showToast(t('Update available — reload to get the latest version.'));
  });
  navigator.serviceWorker.ready.then(reg => {
    reg.addEventListener('updatefound', () => {
      const newWorker = reg.installing;
      if (newWorker) {
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            if (typeof showToast === 'function') showToast(t('Update available — reload to get the latest version.'));
          }
        });
      }
    });
  }).catch(() => {});
}

// Save session on page hide (iPadOS doesn't reliably fire beforeunload)
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener('pagehide', () => { if (typeof endSession === 'function') endSession(); });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && typeof endSession === 'function') endSession(); });
}
