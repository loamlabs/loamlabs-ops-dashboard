// lib/social-rhythm.js
// PURE: how often the NAS job and the Social tab speak, and what the job does next. Shared by the job, the dashboard and the tests.

const RHYTHM = {
    PEEK_IDLE_MS: 60 * 1000,            // nobody on the Social tab: ask "anything new?" once a minute (no database)
    PEEK_ACTIVE_MS: 12 * 1000,          // somebody is using the tab: every 12 seconds (still no database)
    ACTIVE_FOR_MS: 4 * 60 * 1000,       // "using" lasts this long after the last sign of it
    CHECK_EVERY_MS: 5 * 60 * 1000,      // the safety look at the posts: one database read
    CHORES_EVERY_MS: 60 * 60 * 1000,    // the full clock step (tidy old files, look after the Instagram connection)
    DUE_RETRY_MS: 30 * 1000,            // a post is due and has not gone out yet (its picture is still being made): again
    BLIND_EVERY_MS: 60 * 1000,          // the signal does not work: the old rhythm, clock step and folder list every minute
    HERE_EVERY_MS: 60 * 1000,           // the Social tab says "I am in front" at most this often
};
const NAS_QUIET_MINUTES = 3 * RHYTHM.CHECK_EVERY_MS / 60000;   // no sign of the job for this long: "it may be stopped"

/** what the database part of an answer to the job carries, from all posts */
function dueInfo(posts) {
    const due = (posts || []).filter((p) => p.status === 'scheduled' && p.scheduled_at).map((p) => Date.parse(p.scheduled_at)).filter(Number.isFinite).sort((a, b) => a - b).slice(0, 100);
    return { due, publishing: (posts || []).some((p) => p.status === 'publishing' || p.status === 'confirming') };
}

const newState = () => ({ started: false, askedAt: 0, tickAt: 0, due: [], publishing: false, more: false, changedAt: 0, folder: '', offset: 0 });

/**
 * What to do now. `peek` is the dashboard's answer ({ now, tabAt, changedAt, blind }) or null when there is none;
 * `folder` is a fingerprint of the Social folder as it is on the NAS now; `now` is the NAS clock.
 * Returns { tick, ask: 'sync' | 'check' | null, blind, at } where `at` is the time on the dashboard's clock.
 */
function plan(state, peek, folder, now) {
    const blind = !peek || !!peek.blind;
    const at = now + (peek && peek.now ? peek.now - now : state.offset);
    const since = (t) => at - t;
    // a post whose time has passed: at once if the clock has not been called since, otherwise again after a short wait
    const dueNow = state.due.some((t) => t <= at && (t > state.tickAt || since(state.tickAt) >= RHYTHM.DUE_RETRY_MS - 1000));
    const tick = !state.started
        || dueNow
        || (state.publishing && since(state.tickAt) >= RHYTHM.BLIND_EVERY_MS - 1000)
        || since(state.tickAt) >= RHYTHM.CHORES_EVERY_MS
        || (blind && since(state.tickAt) >= RHYTHM.BLIND_EVERY_MS - 2000);
    const sync = !state.started || state.more || folder !== state.folder
        || (!blind && peek.changedAt !== state.changedAt)
        || (blind && since(state.askedAt) >= RHYTHM.BLIND_EVERY_MS - 2000);
    const check = !sync && !tick && since(state.askedAt) >= RHYTHM.CHECK_EVERY_MS - 2000;
    return { tick, ask: sync ? 'sync' : check ? 'check' : null, blind, at };
}

/** how long to sleep before the next look: short while somebody uses the tab, and never past the next posting time */
function sleepFor(state, peek, at) {
    const recent = (t) => !!t && at - t < RHYTHM.ACTIVE_FOR_MS;
    const active = state.more || (!!peek && !peek.blind && (recent(peek.tabAt) || recent(peek.changedAt)));
    let ms = active ? RHYTHM.PEEK_ACTIVE_MS : RHYTHM.PEEK_IDLE_MS;
    const next = state.due.find((t) => t > at);
    if (next !== undefined) ms = Math.min(ms, next - at + 1000);
    if (state.due.some((t) => t <= at)) ms = Math.min(ms, RHYTHM.DUE_RETRY_MS);
    return Math.max(1000, ms);
}

module.exports = { RHYTHM, NAS_QUIET_MINUTES, dueInfo, newState, plan, sleepFor };
