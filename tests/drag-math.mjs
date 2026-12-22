import assert from 'node:assert/strict';
function docDelta(screenDelta, zoom){ return screenDelta / zoom; }
assert.equal(docDelta(20, 0.5), 40);
assert.equal(docDelta(20, 1), 20);
assert.equal(docDelta(20, 2), 10);
console.log('drag-math OK');
