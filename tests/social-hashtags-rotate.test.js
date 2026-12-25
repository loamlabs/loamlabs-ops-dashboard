// Run with: npm test
// Social tab: pinned + rotating default hashtags (round robin), the pointer, the 5-hashtag limit text. No network, no real post.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../lib/social-tags');
const S = require('../lib/social');
const { createMemorySocialStore } = require('../lib/social-store');
const { savePost } = require('../lib/social-run');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const setting = (o) => T.cleanDefaultHashtags({ on: true, pinned: ['#loamlabs', '#handbuiltwheels'], pool: ['#p1', '#p2', '#p3', '#p4', '#p5', '#p6', '#p7'], slots: 2, ...o });

test('round robin: 2 pinned + 3 from the pool, moving on by 3 each new post, wrapping at the end', () => {
  let s = setting();
  const seen = [];
  for (let i = 0; i < 4; i++) { seen.push(T.nextHashtags(s).tags.join(' ')); s = T.advanceHashtags(s); }
  assert.deepEqual(seen, [
    '#loamlabs #handbuiltwheels #p1 #p2 #p3',
    '#loamlabs #handbuiltwheels #p4 #p5 #p6',
    '#loamlabs #handbuiltwheels #p7 #p1 #p2',   // wraps
    '#loamlabs #handbuiltwheels #p3 #p4 #p5',
  ]);
  assert.equal(s.next, 5);   // 12 items taken, 7 in the pool
});

test('a post never gets more than 5 hashtags from the lists, and short lists use what exists', () => {
  assert.equal(T.nextHashtags(setting({ slots: 0 })).tags.length, 5);
  assert.equal(T.nextHashtags(setting({ slots: 5 })).tags.length, 5);
  assert.equal(T.nextHashtags(setting({ pinned: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], slots: 7 })).tags.length, 7);   // pinned alone is over 5: used as asked, and the window warns
  assert.match(T.hashtagSettingWarning(setting({ pinned: ['a', 'b', 'c', 'd', 'e', 'f'], slots: 6 })), /More than 5 hashtags are always on/);
  assert.equal(T.hashtagSettingWarning(setting()), '');
  assert.deepEqual(T.nextHashtags(setting({ pool: ['#only'] })).tags, ['#loamlabs', '#handbuiltwheels', '#only']);   // 1 pool item: no repeats
  assert.deepEqual(T.nextHashtags(setting({ pinned: [], pool: [] })).tags, []);
  assert.equal(T.nextHashtags(setting({ on: false })).tags.length, 0);
  let s = setting({ pool: ['#only'] }); s = T.advanceHashtags(s); assert.equal(s.next, 0);
});

test('the pointer moves only when a NEW post is first saved; editing or reopening a saved post never moves it', async () => {
  const api = read('pages/api/social.js');
  assert.match(api, /if \(action === 'save'\) \{[\s\S]*?if \(!body\.id && out && out\.ok\)[\s\S]*?advanceHashtags[\s\S]*?\}\s*else if \(action === 'move'\)/);   // inside the save branch, chain continues (the real handler is run in social-api-chain.test.js)
  // the same rule, run against the real save and a memory store
  const store = createMemorySocialStore();
  await store.kvSet('default_hashtags', setting());
  const advance = async () => store.kvSet('default_hashtags', T.advanceHashtags(await store.kvGet('default_hashtags', null)));
  const post = { platform: 'instagram', scheduled_at: null, data: { type: 'photo', caption: 'hi', media: [] } };
  const created = await savePost({ store, id: null, input: post, intent: 'draft', now: new Date() });
  if (created.ok) await advance();                       // what the API does for a save without an id
  assert.equal((await store.kvGet('default_hashtags')).next, 3);
  const edited = await savePost({ store, id: created.post.id, input: { ...post, data: { ...post.data, caption: 'changed' } }, intent: 'draft', now: new Date() });
  assert.equal(edited.ok, true);                         // an edit has an id: the API does not advance
  assert.equal((await store.kvGet('default_hashtags')).next, 3);
});

test('the page sends the lists, the server keeps where the rotation stands', () => {
  const api = read('pages/api/social.js');
  assert.match(api, /cleanDefaultHashtags\(\{ \.\.\.\(body\.hashtags \|\| \{\}\), next: before\.next \}\)/);
  const dlg = read('components/tabs/SocialHashtags.js');
  for (const need of ['Always on (pinned)', 'Rotating pool', 'Pinned slots', 'Next post gets: ', 'Load suggested list', 'window.confirm']) assert.ok(dlg.includes(need), need);
  assert.match(dlg, /onSave\(\{ on, pinned, pool, slots \}\)/);
  // loading the suggested list only fills the screen: no save call in that handler
  const handler = dlg.slice(dlg.indexOf('const loadSuggested'), dlg.indexOf('const save'));
  assert.ok(!/onSave/.test(handler));
});

test('suggested list: pinned #loamlabs and #handbuiltwheels, ranked pool, no #customwheels or #hudsonvalley, no duplicates, starts empty', () => {
  const sg = T.SUGGESTED_HASHTAGS;
  assert.deepEqual(sg.pinned, ['#loamlabs', '#handbuiltwheels']);
  assert.deepEqual(sg.pool.slice(0, 4), ['#wheelbuilding', '#wheelbuilder', '#bikebuild', '#cycling']);
  for (const bad of ['#customwheels', '#hudsonvalley']) assert.ok(![...sg.pinned, ...sg.pool].includes(bad));
  assert.equal(new Set([...sg.pinned, ...sg.pool].map((h) => h.toLowerCase())).size, sg.pinned.length + sg.pool.length);
  assert.deepEqual(T.cleanDefaultHashtags(undefined).pool, []);
});

test('the old 30-hashtag text is gone: the limit is 5 everywhere and too many is a warning, not a block', () => {
  assert.equal(S.LIMITS.hashtags, 5);
  const files = ['components/tabs/Social.js', 'components/tabs/SocialCaptionBox.js', 'components/tabs/SocialHashtags.js', 'lib/social.js', 'lib/social-tags.js', 'lib/social-meta.js', 'pages/api/social.js'];
  for (const f of files) {
    const src = read(f).replace(/\(the old limit was 30\)/g, '');
    assert.ok(!/\b30\s+hashtags?\b|hashtags?[^\n]{0,30}\b30\b|limit is 30\b/i.test(src.replace(/MAX_DEFAULT_HASHTAGS = 30/g, '')), f + ' still mentions 30 hashtags');
  }
  const post = { platform: 'instagram', scheduled_at: '2099-01-01T16:00:00Z', data: { type: 'photo', media: [{ kind: 'image', name: 'x.jpg', url: 'https://x/y.jpg' }], caption: '#a #b #c #d #e #f #g' } };
  assert.ok(!/hashtag/.test(S.scheduleProblems(post, new Date('2026-12-25T00:00:00Z')).join(' ')));
});
