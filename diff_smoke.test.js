const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'json_viewer.js'), 'utf8');
const extract = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  assert.notEqual(end, -1, `missing ${endMarker}`);
  return source.slice(start, end).trim();
};

const core = [
  extract('function diffLineRanges(left, right)', 'function copyLegacy(text)'),
  extract('const lcsRows = (leftLines, rightLines)', 'const createThreeWayRows ='),
  extract('const createThreeWayRows = (baseLines, versionALines, versionBLines)', 'const createTwoWayRows ='),
  `globalThis.createThreeWayRows = createThreeWayRows;`,
].join('\n');
const context = vm.createContext({});
vm.runInContext(core, context);
const compare = (base, a, b) => JSON.parse(JSON.stringify(
  context.createThreeWayRows(base, a, b),
));

const lineConflict = compare(['{', '"x":1,', '"y":1', '}'],
  ['{', '"x":2,', '"y":1', '}'],
  ['{', '"x":3,', '"y":1', '}']).find(row => row.statusLines[0] === 2);
assert.equal(lineConflict.conflict, true);

const independentChanges = compare(['{', '"x":1,', '"y":1', '}'],
  ['{', '"x":2,', '"y":1', '}'],
  ['{', '"x":1,', '"y":2', '}']);
assert.equal(independentChanges.some(row => row.conflict), false);

const insertConflict = compare(['a', 'b'], ['a', 'x', 'b'], ['a', 'y', 'b'])
  .find(row => row.statusLines[0] === null);
assert.equal(insertConflict.conflict, true);
assert.deepEqual(insertConflict.statusLines, [null, 2, 2]);

const convergentInsert = compare(['a', 'b'], ['a', 'x', 'b'], ['a', 'x', 'b'])
  .find(row => row.statusLines[0] === null);
assert.equal(convergentInsert.conflict, false);

const deleteModifyConflict = compare(['a', 'b', 'c'], ['a', 'c'], ['a', 'B', 'c'])
  .find(row => row.statusLines[0] === 2);
assert.equal(deleteModifyConflict.conflict, true);
assert.deepEqual(deleteModifyConflict.statusLines, [2, null, 2]);

console.log('three-way diff smoke tests passed');
