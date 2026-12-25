// Run with: npm test
// Social tab polish: the @ popup opens only while typing, the add-to-tag-book dialog survives blur and re-render, spell check, Facebook ticked by default,
// default hashtags and the Instagram 5-hashtag warning. Pure rules from lib/social-tags.js plus structure checks of the components (no network, no real post).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../lib/social-tags');
const { createMemorySocialStore } = require('../lib/social-store');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const box = read('components/tabs/SocialCaptionBox.js');
const tab = read('components/tabs/Social.js');

test('popup on typing: typing after an @ offers the popup; a space or a dismissed token closes it', () => {
  assert.deepEqual(T.mentionOnType('hello @HED', 10, []), { start: 6, query: 'HED' });
  assert.equal(T.mentionOnType('hello @HED', 10, [6]), null);          // "not now" sticks for that @word
  assert.equal(T.mentionOnType('hello world', 11, []), null);
  assert.match(box, /caption\[caret - 1\] === ' '/);                    // a space typed inside the @word closes it for that word
  assert.match(box, /Escape'\) \{ notNow\(\)/);                          // Escape = not now
});

test('no popup on a caret move: moving the cursor to the end of an @word never opens it, and the click handler cannot open it', () => {
  const text = 'ride @HED and more';
  assert.equal(T.mentionAfterCaretMove(text, 10, null), null);                           // popup closed -> stays closed after any caret move or click
  assert.deepEqual(T.mentionAfterCaretMove(text, 9, { start: 5, query: 'HED' }), { start: 5, query: 'HED' });   // open popup stays while the caret is in the word
  assert.equal(T.mentionAfterCaretMove(text, 2, { start: 5, query: 'HED' }), null);      // caret left the word -> closes
  assert.match(box, /const onCaret = \(e\) => setMention\(\(m\) => mentionAfterCaretMove/);
  assert.ok(!/onClick=\{\(e\) => setMention\(activeMention/.test(box), 'a click must not open the popup');
  assert.equal((box.match(/mentionOnType\(/g) || []).length, 1, 'only the typing handler may open the popup');
});

test('the add-to-tag-book dialog survives blur and re-render: its own state, outside the popup, blur and typing never clear it', () => {
  const onBlur = /onBlur=\{\(\) => setTimeout\(\(\) => \{([^}]*)\}, 200\)\}/.exec(box)[1];
  assert.ok(!/setAdding/.test(onBlur), 'blur must not touch the dialog');
  const onText = box.slice(box.indexOf('const onText'), box.indexOf('const pick'));
  assert.ok(!/setAdding\(null\)/.test(onText), 'typing must not close the dialog');
  const popupStart = box.indexOf('{mention && !disabled && (');
  const dialogStart = box.indexOf('{adding && !disabled && (');
  assert.ok(popupStart > 0 && dialogStart > popupStart);
  const popupBlock = box.slice(popupStart, dialogStart);
  assert.ok(popupBlock.trim().endsWith(')}'), 'the dialog is a sibling after the popup block, not inside it');
  assert.ok(!/adding &&/.test(popupBlock));
  assert.match(box, /setAdding\(\{ handle: '', fb: '', query: mention\.query\.trim\(\), mention \}\); setMention\(null\)/);   // the dialog keeps its own copy of the word
  assert.match(box, /pick\(d\.tag, adding\.mention\)/);
  // only Save, Cancel or Escape in the dialog close it
  assert.equal((box.match(/setAdding\(null\)/g) || []).length, 3);
});

test('spell check: the caption box and the first comment box use native English (US) spell check', () => {
  assert.match(box.split("\n").find((l) => l.includes("<textarea")), /spellCheck lang="en-US"/);
  assert.match(tab.split("\n").find((l) => l.includes("<textarea")), /spellCheck lang="en-US"/);
});

test('Facebook default: a new post starts ticked; a saved post keeps its own value', () => {
  assert.match(tab, /const blank = \(date, caption = ''\) => \(\{[^\n]*alsoFacebook: true/);
  // openPost: defaults first, then the saved data on top, so a saved false stays false
  assert.match(tab, /JSON\.parse\(JSON\.stringify\(\{ firstComment: '', alsoFacebook: false, [^\n]*\.\.\.p\.data/);
});

test('default hashtags: cleaning, order, on/off, empty list, new-post text', () => {
  assert.deepEqual(T.cleanDefaultHashtags({ on: true, list: ['mtb', '#Wheels', 'MTB', ' #bike life ', '', 5] }), { on: true, pinned: [], pool: ['#mtb', '#Wheels', '#bikelife', '#5'], slots: 2, next: 0 });   // an older saved list becomes the pool
  assert.deepEqual(T.cleanDefaultHashtags(null), { on: true, pinned: [], pool: [], slots: 2, next: 0 });
  assert.equal(T.defaultCaption(null), '');                                        // starts EMPTY
  assert.equal(T.defaultCaption({ on: true, pinned: ['mtb', 'wheels'] }), '\n\n#mtb #wheels');
  assert.equal(T.defaultCaption({ on: false, pinned: ['mtb'] }), '');
  assert.match(tab, /blank\(d, defaultCaption\(hashtagSetting\)\)/);
  assert.match(tab, /Default hashtags<\/button>/);
});

test('hashtag cap: more than 5 warns (never blocks); keep only the first 5; Facebook text keeps all hashtags', () => {
  const six = 'New wheels\n\n#a #b #c #d #e #f';
  assert.equal(T.hashtagCount(six), 6);
  assert.match(T.hashtagWarning(six), /6 hashtags; Instagram now takes only 5/);
  assert.equal(T.hashtagWarning('#a #b #c #d #e'), '');
  assert.equal(T.keepFirstHashtags(six), 'New wheels\n\n#a #b #c #d #e');
  assert.equal(T.keepFirstHashtags('x #a #b #c #d #e #f #g and end'), 'x #a #b #c #d #e and end');
  assert.equal(T.facebookText(six, []), six);                                       // Facebook has no such cap: same hashtags
  assert.match(box, /Keep only the first \{HASHTAG_LIMIT\}/);
});

test('default hashtags are stored with the other Social settings (one small read) and saved through the API', async () => {
  const api = read('pages/api/social.js');
  assert.match(api, /defaultHashtags = cleanDefaultHashtags\(await store\.kvGet\('default_hashtags', null\)\)/);
  assert.match(api, /action === 'hashtags_save'[\s\S]*kvSet\('default_hashtags', setting\)/);
  const store = createMemorySocialStore();
  await store.kvSet('default_hashtags', T.cleanDefaultHashtags({ on: true, pinned: ['mtb'] }));
  assert.deepEqual(T.cleanDefaultHashtags(await store.kvGet('default_hashtags', null)), { on: true, pinned: ['#mtb'], pool: [], slots: 2, next: 0 });
});
