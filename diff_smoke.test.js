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
  extract('const createTwoWayRows = (pairRows)', 'let diffHunks = []'),
  `globalThis.createThreeWayRows = createThreeWayRows;`,
  `globalThis.twoWay = (a, b) => createTwoWayRows(lcsRows(a, b));`,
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

const twoWay = (a, b) => JSON.parse(JSON.stringify(context.twoWay(a, b)));
const missingKeys = twoWay(['{', '  "a": 1,', '  "b": 2', '}'],
  ['{', '  "b": 2,', '  "c": 3', '}']);
assert.equal(missingKeys.find(row => row.lines[0]?.text.includes('"a"')).lines[1], null);
assert.equal(missingKeys.find(row => row.lines[1]?.text.includes('"c"')).lines[0], null);
assert.equal(missingKeys.find(row => row.lines[0]?.text.includes('"b"')).lines[1].text, '  "b": 2,');

const nestedMissing = twoWay(['{', '  "a": {', '    "id": 1', '  },', '  "tail": 0', '}'],
  ['{', '  "b": {', '    "id": 1', '  },', '  "tail": 0', '}']);
assert.equal(nestedMissing.some(row => row.lines[0]?.text.includes('"id"') &&
  row.lines[1]?.text.includes('"id"')), false);

const arrayInsertion = twoWay(['[', '  1,', '  2', ']'], ['[', '  0,', '  1,', '  2', ']']);
assert.equal(arrayInsertion.find(row => row.lines[1]?.text === '  0,').lines[0], null);
const independentInsertions = compare(['{', '  "z": 1', '}'],
  ['{', '  "a": 1,', '  "z": 1', '}'],
  ['{', '  "b": 1,', '  "z": 1', '}']);
assert.equal(independentInsertions.some(row => row.conflict), false);
assert.equal(independentInsertions.find(row => row.lines[1]?.text.includes('"a"')).lines[2], null);
assert.equal(independentInsertions.find(row => row.lines[2]?.text.includes('"b"')).lines[1], null);
const inserted = Array.from({ length: 3100 }, (_, i) => `inserted-${i}`);
assert.throws(() => context.createThreeWayRows(['start', 'end'],
  ['start', ...inserted, 'end'], ['start', ...inserted, 'end']), /Diff comparison limit/);
const missingArrays = twoWay(['{', '  "a": [', '    1,', '    2', '  ],', '  "keep": 1', '}'],
  ['{', '  "b": [', '    1,', '    2', '  ],', '  "keep": 1', '}']);
assert.equal(missingArrays.some(row => row.lines[0]?.text.trim().startsWith('1') &&
  row.lines[1]?.text.trim().startsWith('1')), false);
console.log('two-way and three-way diff smoke tests passed');
