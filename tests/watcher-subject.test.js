// Run with: npm test   (no network)
// Two Watcher runs start together every morning: the full run and one vendor's run (?vendor=Project321). The vendor run's email subject names the vendor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { subjectStart } = require('../lib/watcher-safety');

test('the full run keeps the subject it had', () => {
  for (const none of [undefined, null, '', '   ']) assert.equal(subjectStart(none), 'Vendor Watcher');
});

test('a one-vendor run names the vendor it was asked for', () => {
  assert.equal(subjectStart('Project321'), 'Vendor Watcher (Project321)');
  assert.equal(subjectStart(' Phil Wood '), 'Vendor Watcher (Phil Wood)');
});

test('the report email in sync.js builds its subject from the run\'s vendor', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'sync.js'), 'utf8');
  assert.ok(src.includes('subject: `${subjectStart(req.query?.vendor)}: ${totalAlerts} Updates'));
  assert.equal(src.includes('subject: `Vendor Watcher: '), false);
});
