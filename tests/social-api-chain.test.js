// Run with: npm test
// The real /api/social handler, run against a memory store: every action still answers its own result (no action falls into "Unknown action."),
// and the hashtag rotation moves only when a NEW post saves successfully. No network, no Meta call, no token.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { transform } = require('sucrase');
const { createMemorySocialStore } = require('../lib/social-store');
const T = require('../lib/social-tags');

const FILE = path.join(__dirname, '..', 'pages', 'api', 'social.js');

/** the handler compiled from the real source, with only the outside world replaced: the database client, the mail client and the cache signal */
function loadHandler(store) {
  const code = transform(fs.readFileSync(FILE, 'utf8'), { transforms: ['imports'] }).code;
  const m = new Module(FILE, null); m.filename = FILE; m.paths = Module._nodeModulePaths(path.dirname(FILE));
  const signal = { tabSeen: async () => {}, peek: async () => ({}), changed: async () => {}, jobAt: async () => 0 };
  const orig = Module._load;
  Module._load = function (request, parent, isMain) {
    if (parent === m) {
      if (request === '@supabase/supabase-js') return { createClient: () => ({}) };
      if (request === 'resend') return { Resend: class { constructor() { this.emails = { send: async () => ({}) }; } } };
      if (request === '../../lib/social-store') return { createSupabaseSocialStore: () => store };
      if (request === '../../lib/social-signal') return { vercelSignal: () => signal };
    }
    return orig.call(this, request, parent, isMain);
  };
  try { m._compile(code, FILE); } finally { Module._load = orig; }
  return m.exports.default;
}
const run = async (handler, body) => {
  const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await handler({ method: 'POST', headers: { 'x-dashboard-auth': 'pw' }, body }, res);
  return res;
};
const draft = (caption = 'hi') => ({ platform: 'instagram', scheduled_at: null, data: { type: 'photo', caption, media: [] } });
const setting = () => T.cleanDefaultHashtags({ on: true, pinned: ['#a', '#b'], pool: ['#1', '#2', '#3', '#4', '#5', '#6', '#7'], slots: 2 });
async function setup() {
  process.env.DASHBOARD_PASSWORD = 'pw'; process.env.SUPABASE_URL = 'http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'; process.env.CRON_SECRET = 'c';
  const store = createMemorySocialStore();
  await store.kvSet('default_hashtags', setting());
  return { store, handler: loadHandler(store), next: async () => (await store.kvGet('default_hashtags')).next };
}

test('save: a NEW post saves and the rotation moves once', async () => {
  const { handler, next } = await setup();
  const r = await run(handler, { action: 'save', intent: 'draft', post: draft() });
  assert.equal(r.code, 200); assert.equal(r.body.ok, true); assert.ok(r.body.post.id);
  assert.equal(await next(), 3);
});

test('save: an EXISTING post (with an id) saves, answers ok, never "Unknown action", and the rotation does not move', async () => {
  const { handler, next } = await setup();
  const created = await run(handler, { action: 'save', intent: 'draft', post: draft() });
  const r = await run(handler, { action: 'save', id: created.body.post.id, intent: 'draft', post: draft('edited') });
  assert.equal(r.code, 200); assert.equal(r.body.ok, true); assert.equal(r.body.post.data.caption, 'edited');
  assert.notEqual(r.body.error, 'Unknown action.');
  assert.equal(await next(), 3);   // only the first save moved it
});

test('save: a save that fails returns its own error (not "Unknown action"), and the rotation does not move', async () => {
  const { handler, next } = await setup();
  const r = await run(handler, { action: 'save', intent: 'schedule', post: draft() });   // no picture, no day: cannot be scheduled
  assert.equal(r.code, 400); assert.equal(r.body.ok, false);
  assert.ok(r.body.error && r.body.error !== 'Unknown action.', r.body.error);
  assert.equal(await next(), 0);
  const gone = await run(handler, { action: 'save', id: 'no-such-post', intent: 'draft', post: draft() });
  assert.equal(gone.code, 400); assert.match(gone.body.error, /no longer exists/);
  assert.equal(await next(), 0);
});

test('move, duplicate and delete each answer their normal result', async () => {
  const { handler, next } = await setup();
  const id = (await run(handler, { action: 'save', intent: 'draft', post: draft() })).body.post.id;
  const mv = await run(handler, { action: 'move', id, date: '2099-01-02' });
  assert.equal(mv.code, 200); assert.equal(mv.body.ok, true);
  const du = await run(handler, { action: 'duplicate', id });
  assert.equal(du.code, 200); assert.equal(du.body.ok, true);
  const del = await run(handler, { action: 'delete', id });
  assert.equal(del.code, 200); assert.equal(del.body.ok, true);
  assert.equal(await next(), 3);   // duplicate, move and delete did not move the rotation
});

test('tag_save, tag_delete, hashtags_save, tag_import and tag_import_undo each answer their normal result', async () => {
  const { store, handler, next } = await setup();
  const ts = await run(handler, { action: 'tag_save', tag: { display: 'HED', instagram: 'hedwheels', facebook_name: 'HED Cycling' } });
  assert.equal(ts.code, 200); assert.equal(ts.body.ok, true); assert.ok(ts.body.tag.id);
  const td = await run(handler, { action: 'tag_delete', id: ts.body.tag.id });
  assert.equal(td.code, 200); assert.equal(td.body.ok, true);
  const hs = await run(handler, { action: 'hashtags_save', hashtags: { on: true, pinned: ['x'], pool: ['y', 'z'], slots: 1 } });
  assert.equal(hs.code, 200); assert.equal(hs.body.ok, true); assert.deepEqual(hs.body.defaultHashtags.pinned, ['#x']);
  assert.equal(await next(), 0);   // saving the lists keeps where the rotation stands
  await store.insertTag({ display: 'mine', aliases: [], instagram: 'mine_one', facebook_name: '' });
  const imp = await run(handler, { action: 'tag_import', handles: ['New_One', 'mine_one', 'new_one', 'bad name!'] });
  assert.equal(imp.code, 200); assert.equal(imp.body.ok, true); assert.equal(imp.body.added, 1); assert.ok(/^imp-/.test(imp.body.batch));
  assert.equal((await store.listTags()).length, 2);
  const un = await run(handler, { action: 'tag_import_undo', batch: imp.body.batch });
  assert.equal(un.code, 200); assert.equal(un.body.ok, true); assert.equal(un.body.removed, 1);
  assert.equal((await store.listTags()).length, 1);   // the hand-made tag stays
  const badUndo = await run(handler, { action: 'tag_import_undo', batch: 'nope' });
  assert.equal(badUndo.body.ok, false); assert.notEqual(badUndo.body.error, 'Unknown action.');
});

test('a truly unknown action still answers 400 "Unknown action."', async () => {
  const { handler } = await setup();
  const r = await run(handler, { action: 'no_such_thing' });
  assert.equal(r.code, 400); assert.equal(r.body.error, 'Unknown action.');
});

test('snippets and looks (the other actions in the chain) still answer', async () => {
  const { handler } = await setup();
  const sn = await run(handler, { action: 'snippets', snippets: [{ name: 'a', text: 'b' }] });
  assert.equal(sn.code, 200); assert.equal(sn.body.ok, true);
  const lk = await run(handler, { action: 'looks', looks: [] });
  assert.notEqual(lk.body.error, 'Unknown action.');
});
