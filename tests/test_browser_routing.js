// Run with: node tests/test_browser_routing.js
// These checks do not require Chrome or a microphone.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const extension = path.join(__dirname, '..', 'extension');
const env = {
  console,
  importScripts: function (name) {
    vm.runInContext(fs.readFileSync(path.join(extension, name), 'utf8'), context);
  },
  chrome: {
    runtime: {onMessage:{addListener:()=>{}},onInstalled:{addListener:()=>{}},onStartup:{addListener:()=>{}}},
  },
};
const context = vm.createContext(env);
vm.runInContext(fs.readFileSync(path.join(extension, 'worker.js'), 'utf8'), context);
const check = (expression) => vm.runInContext(expression, context);
assert.equal(check("matchPhrase('hi', DEFAULT_ALIASES)"), null);
assert.equal(check("matchPhrase('hello voicepilot', DEFAULT_ALIASES)"), 'wake');
assert.equal(check("matchPhrase('scroll down', DEFAULT_ALIASES)"), 'down');
assert.equal(check("matchPhrase('weather today', DEFAULT_ALIASES)"), 'weather');
assert.equal(check("speechUtility('what is 25 plus 15').answer"), 40);
assert.equal(check("speechUtility('what is four times five').answer"), 20);
assert.equal(check("speechUtility('what is 2 divided by 0').error"), 'Cannot divide by zero');
assert.equal(check("speechUtility('search google for birds').query"), 'birds');
assert.equal(check("speechUtility('open calendar').action"), 'open_calendar');
console.log('9 browser command parser tests: PASS');
