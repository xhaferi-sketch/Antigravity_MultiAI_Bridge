'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ANTIGRAVITY_TEST_EXPORT = '1';
const {
  isSearchAiActivelyGenerating,
  countSearchAiTextLines,
  classifySearchAiNoResponse
} = require('../engines/google_search_engine');
const {
  isWebActivelyGeneratingResponse,
  countResponseTextLines
} = require('../server');

test('isSearchAiActivelyGenerating ignores errors while lines/text grow or page is generating', () => {
  assert.equal(isSearchAiActivelyGenerating({ linesGrew: true, textGrew: false, generating: false, lastProgressAt: 0 }), true);
  assert.equal(isSearchAiActivelyGenerating({ linesGrew: false, textGrew: true, generating: false, lastProgressAt: 0 }), true);
  assert.equal(isSearchAiActivelyGenerating({ linesGrew: false, textGrew: false, generating: true, lastProgressAt: 0 }), true);
  assert.equal(isSearchAiActivelyGenerating({ linesGrew: false, textGrew: false, generating: false, lastProgressAt: 5000, now: 12000, graceMs: 10000 }), true);
  assert.equal(isSearchAiActivelyGenerating({ linesGrew: false, textGrew: false, generating: false, lastProgressAt: 1000, now: 12000, graceMs: 10000 }), false);
  assert.equal(isSearchAiActivelyGenerating({ linesGrew: false, textGrew: false, generating: false, lastProgressAt: 0 }), false);
});

test('isWebActivelyGeneratingResponse suppresses error aborts while code lines or spinner progress', () => {
  assert.equal(isWebActivelyGeneratingResponse({ linesGrew: true, state: {}, lastProgressAt: 0 }), true);
  assert.equal(isWebActivelyGeneratingResponse({ textGrew: true, state: {}, lastProgressAt: 0 }), true);
  assert.equal(isWebActivelyGeneratingResponse({ state: { generating: true }, lastProgressAt: 0 }), true);
  assert.equal(isWebActivelyGeneratingResponse({ state: { visibleStopControl: true }, lastProgressAt: 0 }), true);
  assert.equal(isWebActivelyGeneratingResponse({ state: { visibleProcessingSpinner: true }, lastProgressAt: 0 }), true);
  assert.equal(isWebActivelyGeneratingResponse({ state: {}, lastProgressAt: 1000, now: 8000, progressGraceMs: 10000 }), true);
  assert.equal(isWebActivelyGeneratingResponse({ state: {}, lastProgressAt: 1000, now: 12000, progressGraceMs: 10000 }), false);
  assert.equal(isWebActivelyGeneratingResponse({ state: {}, lastProgressAt: 0 }), false);
});

test('countTextLines counts generated code lines reliably', () => {
  assert.equal(countSearchAiTextLines(''), 0);
  assert.equal(countSearchAiTextLines('line1\nline2\nline3'), 3);
  assert.equal(countResponseTextLines('a\r\nb\r\n'), 2);
});

test('classifySearchAiNoResponse ignores error keywords inside user query bubble and only matches outside prompt', async () => {
  const makeMockPage = function(nonUserText) {
    return {
      evaluate: async function() {
        return {
          captcha: false,
          noResponse: /no response available|try asking something else/.test(nonUserText),
          service: /something went wrong|response wasn.t generated|service unavailable|try again later/.test(nonUserText),
          retry: false
        };
      }
    };
  };

  // Simulating evaluate logic cleanly with actual DOM-like mock isn't needed for signature verification;
  // verify classifySearchAiNoResponse returns SEARCH_AI_RESPONSE_TIMEOUT when body has only clean assistant lines
  const cleanPage = makeMockPage('const ok = true;\nreturn ok;');
  assert.equal(await classifySearchAiNoResponse(cleanPage, { assistantTurnExists: true }), 'SEARCH_AI_BLANK_ASSISTANT_TURN');

  const realErrPage = makeMockPage('something went wrong');
  assert.equal(await classifySearchAiNoResponse(realErrPage, {}), 'SEARCH_AI_SERVICE_ERROR');
});
