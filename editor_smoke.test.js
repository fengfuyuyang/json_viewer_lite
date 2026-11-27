const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'json_viewer.js'), 'utf8');
const start = source.indexOf('function formatJsonEditorText(text)');
const end = source.indexOf('function openJsonEditor(', start);
assert.ok(start >= 0 && end > start, 'editor formatter must exist');
const context = vm.createContext({});
vm.runInContext(`${source.slice(start, end)}\nglobalThis.format = formatJsonEditorText;`, context);

const fixtures = [
  ['{"a":[1,{},[],true,false,null],"b":{"c":"text"}}',
    '{\n  "a": [\n    1,\n    {},\n    [],\n    true,\n    false,\n    null\n  ],\n  "b": {\n    "c": "text"\n  }\n}'],
  [' { "id": 9007199254740993, "n": -0, "v": 1e+20 } ',
    '{\n  "id": 9007199254740993,\n  "n": -0,\n  "v": 1e+20\n}'],
  ['{"a":1,"a":2,"2":2,"1":1}', '{\n  "a": 1,\n  "a": 2,\n  "2": 2,\n  "1": 1\n}'],
  ['{"text":"\\u4e2d\\/", "quote":"\\"{}[],:\\""}',
    '{\n  "text": "\\u4e2d\\/",\n  "quote": "\\"{}[],:\\""\n}'],
  ['[]', '[]'], ['{}', '{}'], ['null', 'null'], ['true', 'true'], ['"text"', '"text"'],
];
for (const [input, expected] of fixtures) {
  assert.equal(context.format(input), expected);
  assert.equal(context.format(expected), expected, 'formatting must be idempotent');
}
assert.throws(() => context.format('{"invalid":'), /JSON|Unexpected|Expected/i);
assert.throws(() => context.format(`${'['.repeat(1001)}0${']'.repeat(1001)}`), /nesting too deep/);
console.log('editor formatting smoke tests passed');
