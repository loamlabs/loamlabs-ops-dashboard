// Run with: npm test
// Tag 'close-only': the Watcher may close a variant when the vendor is out, but never switches a DENY variant to continue-selling.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'sync.js'), 'utf8').replace(/\r\n/g, '\n');

test('the stock decision: close when the vendor is out; open only when the rule does not say close-only', () => {
  const k = src.indexOf("if (rule.auto_update === true && currentEffectiveBtiFlag !== true && shopifyQty <= 0");
  assert.ok(k > 0);
  const block = src.slice(k, src.indexOf('let forceNeedsReview', k));
  assert.match(block, /!vendorInStock && variant\.inventoryPolicy === 'CONTINUE'[\s\S]*stockAction = 'deny'/);                 // closing is unchanged
  assert.match(block, /vendorInStock && variant\.inventoryPolicy === 'DENY' && !hasTag\(rule, 'close-only'\)[\s\S]*stockAction = 'continue'/);   // opening is guarded
  assert.equal((block.match(/stockAction = 'continue'/g) || []).length, 1);
});
test('close-only is the only way to the "continue" write besides the normal rule: no other place sets continue', () => {
  assert.equal((src.match(/stockAction = 'continue'/g) || []).length, 1);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'lib', 'watcher-safety.js'), 'utf8'), /CLOSE-ONLY \(tag 'close-only'\)/);
});
