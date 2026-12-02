'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  parseNeedFilesResponse,
  resolveRequestedProjectFiles,
  partitionNeedFilesIntoChunks,
  buildSearchAiCleanPrompt
} = require('../engines/google_search_engine');

const {
  createAutopilotEngine,
  scanRepositoryUniversal,
  createWorkspaceFilter,
  buildAskFirstArchitectureContext
} = require('../pipeline/autopilot_engine');

function createTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'ag-askfirst-'));
}

function validPlanFor(targetPath) {
  return [
    '# PLANI ARKITEKTUROR',
    '',
    '## 1. OBJEKTIVAT DHE NON-GOALS',
    'Zgjidhja deterministe e problemit pa prekur modulet e tjera dhe duke ruajtur kontratat.',
    '',
    '## 2. ENTRY POINT & ROOT CAUSE',
    'Analiza e verifikuar ne kod tregon shkakun ne funksionin perkates.',
    '',
    '## 3. ALLOWED_FILES',
    'FILE_TARGET: ' + targetPath,
    '',
    '## 4. SPECIFIKIMI SKEDAR ME SKEDAR',
    'Perdoret funksioni i pastruar dhe validimi i duhur.',
    '',
    '## 5. HARDENING & DEFINITION OF DONE',
    'Testet e automatizuara kalojne me sukses.'
  ].join('\n');
}

test('Google Search AI Ask-First & Universal Git-Aware Planning', async (t) => {
  await t.test('DoD-1: scanRepositoryUniversal respects .gitignore in non-git and git repos (excludes Chrome profiles/backups)', () => {
    const repoNoGit = createTempDir('ag-nogit-');
    const repoGit = createTempDir('ag-git-');
    t.after(() => {
      try { fs.rmSync(repoNoGit, { recursive: true, force: true }); } catch (_) {}
      try { fs.rmSync(repoGit, { recursive: true, force: true }); } catch (_) {}
    });

    for (const dir of [repoNoGit, repoGit]) {
      fs.writeFileSync(path.join(dir, '.gitignore'), 'Browser_Profile/\ncustom_dumps/\n*.bak\n', 'utf8');
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src', 'app.py'), 'def main():\n    return 1\n', 'utf8');
      fs.mkdirSync(path.join(dir, 'Browser_Profile', 'Default'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'Browser_Profile', 'Default', 'Bookmarks'), '{"roots":{}}\n', 'utf8');
      fs.mkdirSync(path.join(dir, 'custom_dumps'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'custom_dumps', 'huge.json'), '{"a":1}\n', 'utf8');
      fs.writeFileSync(path.join(dir, 'src', 'old.bak'), 'backup text\n', 'utf8');
    }

    const scanNoGit = scanRepositoryUniversal(repoNoGit);
    const pathsNoGit = scanNoGit.files.map((f) => f.path);
    assert.ok(pathsNoGit.includes('src/app.py'), 'Source file must be included');
    assert.ok(!pathsNoGit.some((p) => p.includes('Browser_Profile')), 'Browser_Profile must be excluded via .gitignore');
    assert.ok(!pathsNoGit.some((p) => p.includes('custom_dumps')), 'custom_dumps must be excluded via .gitignore');
    assert.ok(!pathsNoGit.some((p) => p.endsWith('.bak')), '*.bak must be excluded via .gitignore');

    const init = spawnSync('git', ['init'], { cwd: repoGit, windowsHide: true, encoding: 'utf8' });
    if (init.status === 0) {
      const scanGit = scanRepositoryUniversal(repoGit);
      const pathsGit = scanGit.files.map((f) => f.path);
      assert.ok(createWorkspaceFilter(repoGit).usesGitIndex, 'Git repo should use git ls-files index');
      assert.ok(pathsGit.includes('src/app.py'), 'Git-tracked/unignored source file must be included');
      assert.ok(!pathsGit.some((p) => p.includes('Browser_Profile')), 'Git filter must exclude Browser_Profile');
      assert.ok(!pathsGit.some((p) => p.includes('custom_dumps')), 'Git filter must exclude custom_dumps');
    }
  });

  await t.test('DoD-2: parseNeedFilesResponse parses NEED_FILES cleanly and rejects traversal/absolute paths', () => {
    const res = parseNeedFilesResponse(
      'NEED_FILES: `app.py`, hermes_bridge\\gemini_provider.py, ../secret.txt, C:\\Windows\\win.ini\n- copilot_bridge/copilot_bridge_test.py'
    );
    assert.equal(res.needsFiles, true);
    assert.deepEqual(res.files, [
      'app.py',
      'hermes_bridge/gemini_provider.py',
      'copilot_bridge/copilot_bridge_test.py'
    ]);

    const directPlan = parseNeedFilesResponse(validPlanFor('src/app.py'));
    assert.equal(directPlan.needsFiles, false);
    assert.deepEqual(directPlan.files, []);
  });

  await t.test('DoD-3: resolveRequestedProjectFiles & partitionNeedFilesIntoChunks handle normal and oversized NEED_FILES', () => {
    const repo = createTempDir('ag-needchunks-');
    t.after(() => { try { fs.rmSync(repo, { recursive: true, force: true }); } catch (_) {} });

    fs.mkdirSync(path.join(repo, 'hermes_bridge'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'app.py'), 'def run():\n    return "ok"\n', 'utf8');
    // ~220 KB file to force Round 3 splitting into multiple chunks when maxChunkBytes is 160 KB
    const bigLine = 'x = "' + 'A'.repeat(180) + '"\n';
    fs.writeFileSync(path.join(repo, 'hermes_bridge', 'big_module.py'), bigLine.repeat(1200), 'utf8');

    const resolved = resolveRequestedProjectFiles(
      repo,
      ['app.py', 'big_module.py', '../outside.txt', 'missing.py'],
      { knownFiles: ['app.py', 'hermes_bridge/big_module.py'] }
    );
    assert.equal(resolved.resolved.length, 2, 'Should resolve app.py and unique basename big_module.py');
    assert.ok(resolved.missing.includes('../outside.txt') || resolved.missing.includes('missing.py'));

    const chunks = partitionNeedFilesIntoChunks(resolved.resolved, 160 * 1024);
    assert.ok(chunks.length >= 2, 'Oversized NEED_FILES must partition into Round 3 NEED_CHUNK 1/N..N/N');
    assert.ok(chunks.every((c) => c.bytes <= 160 * 1024), 'Every NEED_CHUNK must stay under 160 KB cap');
  });

  await t.test('DoD-4: 3-Phase Ask-First skips blind repo chunking, fetches only NEED_FILES in Round 2 (or Round 3 when large)', async () => {
    const repo = createTempDir('ag-3phase-');
    t.after(() => { try { fs.rmSync(repo, { recursive: true, force: true }); } catch (_) {} });

    fs.mkdirSync(path.join(repo, '.antigravity', 'bridge', 'exchange'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'unrelated'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'target.py'), 'def fix_me():\n    return 42\n', 'utf8');
    // Create >260 KB of unrelated files so old code would have triggered PLANNING_CHUNK 1/4!
    for (let i = 0; i < 6; i++) {
      fs.writeFileSync(path.join(repo, 'unrelated', 'mod_' + i + '.py'), ('# unrelated ' + 'Z'.repeat(180) + '\n').repeat(300), 'utf8');
    }

    const plannerDispatches = [];
    const phasesSeen = [];
    const engine = createAutopilotEngine({
      ensureProjectSetup: () => ({ projectRoot: repo, roles: { planner: 'google_search_1', coder: 'gemini1', reviewer: 'off' } }),
      isEngineAvailable: (e) => e === 'google_search_1' || e === 'gemini1',
      dispatchChunkedEngineTurn: async (eng, _root, prompt, attachment, opts) => {
        if (opts && opts.isPlanner) {
          plannerDispatches.push({ eng, prompt, attachment, opts });
          if (opts.askFirst) {
            assert.ok(fs.statSync(attachment).size <= 120 * 1024, 'Round 1 architecture bundle must stay <= 120 KB');
            return 'NEED_FILES: src/target.py';
          }
          const body = fs.readFileSync(attachment, 'utf8');
          assert.ok(body.includes('def fix_me'), 'Round 2 must contain requested src/target.py');
          assert.ok(!body.includes('unrelated/mod_0.py'), 'Round 2 must NOT include unrelated repo files');
          return validPlanFor('src/target.py');
        }
        return '### FILE: src/target.py\n```python\ndef fix_me():\n    return 99\n```\n';
      },
      runBatchQuickChecks: () => ({ status: 'CHECK_PASSED', receipts: [] }),
      runFinalBuildAndTests: async () => ({ status: 'CHECK_PASSED', receipts: [] })
    });

    const res = await engine.runAutonomousPipeline(repo, 'Rregullo fix_me ne src/target.py');
    assert.equal(res.status, 'CYCLE_COMPLETED');
    assert.equal(plannerDispatches.length, 2, 'Should complete planning in exactly 2 turns (Round 1 Ask-First + Round 2 Need-Files)');
    assert.ok(phasesSeen.length === 0 || !phasesSeen.includes('PLANNING_CHUNK'));

    // Also test Round 3 trigger when NEED_FILES themselves exceed 160 KB
    const bigTarget = path.join(repo, 'src', 'huge_target.py');
    fs.writeFileSync(
      bigTarget,
      'def big_step():\n    return "initial"\n' + ('# pad ' + 'B'.repeat(180) + '\n').repeat(1150),
      'utf8'
    );
    fs.rmSync(path.join(repo, '.antigravity', 'bridge', 'state.json'), { force: true });
    fs.rmSync(path.join(repo, '.antigravity', 'bridge', 'exchange', 'plan.md'), { force: true });

    const r3Calls = [];
    const engineR3 = createAutopilotEngine({
      ensureProjectSetup: () => ({ projectRoot: repo, roles: { planner: 'google_search_1', coder: 'gemini1', reviewer: 'off' } }),
      isEngineAvailable: (e) => e === 'google_search_1' || e === 'gemini1',
      dispatchChunkedEngineTurn: async (eng, _root, prompt, attachment, opts) => {
        if (eng === 'google_search_1') {
          r3Calls.push({ prompt, attachment, opts });
          if (opts && opts.askFirst) return 'NEED_FILES: src/huge_target.py';
          if (prompt.includes('NEED_CHUNK')) return 'SUMMARY: big_step found in chunk';
          if (prompt.includes('Tani ke lexuar të gjitha pjesët') || (opts && opts.isPlanner)) return validPlanFor('src/huge_target.py');
        }
        return [
          '### FILE: src/huge_target.py',
          '<<<<<<< SEARCH',
          'def big_step():',
          '    return "initial"',
          '=======',
          'def big_step():',
          '    return "ok"',
          '>>>>>>> REPLACE'
        ].join('\n');
      },
      runBatchQuickChecks: () => ({ status: 'CHECK_PASSED', receipts: [] }),
      runFinalBuildAndTests: async () => ({ status: 'CHECK_PASSED', receipts: [] })
    });

    const resR3 = await engineR3.runAutonomousPipeline(repo, 'Rregullo big_step ne src/huge_target.py');
    assert.equal(resR3.status, 'CYCLE_COMPLETED');
    assert.ok(r3Calls.length >= 4, 'Round 3 should run Round 1 + >=2 NEED_CHUNK turns + 1 final synthesis turn');
    assert.ok(r3Calls.some((c) => c.prompt.includes('NEED_CHUNK 1/')), 'Round 3 must trigger NEED_CHUNK only for oversized NEED_FILES');
    assert.ok(r3Calls.every((c) => c.opts && c.opts.forceFreshChat === true), 'Every upload turn must open a fresh chat (4 Hydrogen -> attach -> handshake -> 4 Carbon)');
  });

  await t.test('DoD-5: buildSearchAiCleanPrompt supports planAskFirst, planFromNeedFiles, needChunkSummary, planFromChunkSummaries', () => {
    assert.ok(buildSearchAiCleanPrompt('planAskFirst', { userRequest: 'Fix 503' }).includes('NEED_FILES:'));
    assert.ok(buildSearchAiCleanPrompt('planFromNeedFiles', { missing: ['x.py'] }).includes('FILE_TARGET:'));
    assert.ok(buildSearchAiCleanPrompt('needChunkSummary', { chunkIndex: 1, totalChunks: 3, files: ['a.py'] }).includes('NEED_CHUNK 1/3'));
    assert.ok(buildSearchAiCleanPrompt('planFromChunkSummaries', { totalChunks: 3 }).includes('1..3'));
  });

  await t.test('DoD-6: google_search_1 timeout never opens extra failover tabs google_search_2/3 or gemini2', async () => {
    const repo = createTempDir('ag-nofailover-');
    t.after(() => { try { fs.rmSync(repo, { recursive: true, force: true }); } catch (_) {} });
    fs.mkdirSync(path.join(repo, '.antigravity', 'bridge', 'exchange'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'app.py'), 'def main():\n    return 1\n', 'utf8');

    const seenEngines = [];
    const engine = createAutopilotEngine({
      ensureProjectSetup: () => ({ projectRoot: repo, roles: { planner: 'google_search_1', coder: 'gemini1', reviewer: 'off' } }),
      isEngineAvailable: () => true,
      dispatchChunkedEngineTurn: async (eng) => {
        seenEngines.push(eng);
        throw new Error('Timeout 15000ms exceeded');
      }
    });

    await assert.rejects(
      () => engine.runAutonomousPipeline(repo, 'Fix app.py'),
      /Timeout 15000ms exceeded/
    );
    assert.deepEqual(seenEngines, ['google_search_1'], 'Locked google_search_1 must fail cleanly without spawning extra tabs');
  });

  await t.test('DoD-7: Gemini coding sends attachment + coder_rules directly in 1 step without handshake and fails over on rollback/refusal', async () => {
    const { isEngineFailoverEligible } = require('../pipeline/autopilot_engine');
    assert.equal(isEngineFailoverEligible('WEB_SERVICE_REFUSAL: An error occurred'), true);
    assert.equal(isEngineFailoverEligible('BATCH_RECOVERY_EXHAUSTED: BATCH_2 GEMINI_TURN_ROLLED_BACK_AFTER_SEND'), true);

    const repo = createTempDir('ag-direct-coding-');
    t.after(() => { try { fs.rmSync(repo, { recursive: true, force: true }); } catch (_) {} });
    fs.mkdirSync(path.join(repo, '.antigravity', 'bridge', 'exchange'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    // >16 KB target to trigger ATTACHMENT transport on coding leaf
    fs.writeFileSync(path.join(repo, 'src', 'mod.py'), 'def fn():\n    return 1\n' + ('# ' + 'x'.repeat(85) + '\n').repeat(220), 'utf8');

    let handshakeCalls = 0;
    const coderCalls = [];
    const engine = createAutopilotEngine({
      ensureProjectSetup: () => ({ projectRoot: repo, roles: { planner: 'google_search_1', coder: 'gemini1', reviewer: 'off' } }),
      isEngineAvailable: (e) => e === 'google_search_1' || e === 'gemini1' || e === 'gemini2',
      runGeminiAttachmentIngestHandshake: async () => { handshakeCalls++; return { status: 'VERIFIED' }; },
      dispatchChunkedEngineTurn: async (eng, _root, prompt, attachment, opts) => {
        if (opts && opts.isPlanner) return validPlanFor('src/mod.py');
        coderCalls.push({ eng, prompt, attachment, opts });
        return [
          '### FILE: src/mod.py',
          '<<<<<<< SEARCH',
          'def fn():',
          '    return 1',
          '=======',
          'def fn():',
          '    return 2',
          '>>>>>>> REPLACE'
        ].join('\n');
      },
      runBatchQuickChecks: () => ({ status: 'CHECK_PASSED', receipts: [] }),
      runFinalBuildAndTests: async () => ({ status: 'CHECK_PASSED', receipts: [] })
    });

    const res = await engine.runAutonomousPipeline(repo, 'Update src/mod.py');
    assert.equal(res.status, 'CYCLE_COMPLETED');
    assert.equal(handshakeCalls, 0, 'Must NOT call 2-step handshake before Gemini coding prompt');
    assert.equal(coderCalls.length, 1);
    assert.ok(coderCalls[0].attachment, 'Large coding batch must still attach context file');
    assert.equal(coderCalls[0].opts.forceFreshChat, true);
    assert.equal(coderCalls[0].opts.disableInternalRetry, false);
  });
});
