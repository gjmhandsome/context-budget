import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,openSync,closeSync} from 'node:fs';
import {tmpdir,devNull} from 'node:os';
import {join} from 'node:path';
import {MAX_INPUT} from '../docs/pack.mjs';

const example = 'docs/example.json';
const run = (...args) => spawnSync(process.execPath, ['cli.mjs',...args], {
  cwd:new URL('../',import.meta.url), encoding:'utf8', timeout:5000
});

test('stdout is the exact Markdown payload', () => {
  const {status,stdout,stderr} = run(example);
  assert.equal(status,0);
  assert.equal(stderr,'');
  assert.equal(Buffer.byteLength(stdout),461);
  assert.match(stdout,/^## Review request\n/);
  assert.match(stdout,/succeeds\.\n\n$/);
});

test('a byte override narrows output and the report contains no section content', () => {
  const result = run('--limit','108',example,'--report');
  assert.equal(result.status,0);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.limit,108);
  assert.equal(summary.used,108);
  assert.equal(summary.score,5);
  assert.equal(summary.sections.filter(s=>s.include).length,1);
  assert.doesNotMatch(result.stdout,/Review request|Check the proposed|output/);
});

test('fit reports two possible trade-offs by ID without exposing section text', () => {
  const result = run(example,'--limit','350','--fit','rule');
  assert.equal(result.status,0);
  assert.equal(result.stderr,'');
  assert.doesNotMatch(result.stdout,/Hold policy|Review request|reserved|Existing test|function canCollect/);
  const {next,pin} = JSON.parse(result.stdout);
  assert.deepEqual(next,{limit:361,extra:11,added:['rule'],removed:['test']});
  assert.deepEqual(pin,{required:249,shortfall:0,changes:{added:['rule'],removed:['code']}});
  const blocked = run(example,'--limit','0','--fit','task');
  assert.equal(blocked.status,0);
  assert.equal(JSON.parse(blocked.stdout).next.limit,108);
});

test('blocked runs return code 1 without leaking partial Markdown', () => {
  const base = run(example,'--limit','0');
  assert.equal(base.status,1);
  assert.equal(base.stdout,'');
  assert.match(base.stderr,/108 bytes/);
  const report = run(example,'--limit=107','--report');
  assert.equal(report.status,1);
  assert.equal(JSON.parse(report.stdout).shortfall,1);
});

test('invalid syntax, paths, ranges and malformed files return code 2', () => {
  for (const args of [[],['missing.json'],['docs'],[example,example],[example,'--limit','0.5'],
    [example,'--fit','nomatch'],[example,'--fit','rule','--report'],[example,'--fit','rule','--fit','rule'],
    [example,'--report','--report'],[example,'--unknown'],[example,'--limit','1048577'],['package.json']]) {
    const result = run(...args);
    assert.equal(result.status,2);
    assert.equal(result.stdout,'');
    assert.doesNotMatch(result.stderr,/missing\.json|at cli/);
  }
});

test('invalid UTF-8, oversized input and syntax errors have safe diagnostics', t => {
  const dir = mkdtempSync(join(tmpdir(),'context-budget-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const name = join(dir,'example.json');
  for (const [data,pattern] of [[Buffer.from([0xff]),/UTF-8/],[Buffer.alloc(MAX_INPUT+1),/2 MiB/],['secret',/valid project/]]) {
    writeFileSync(name,data);
    const result = run(name);
    assert.equal(result.status,2);
    assert.match(result.stderr,pattern);
    assert.doesNotMatch(result.stderr,/secret/);
    assert.equal(result.stdout,'');
  }
});

test('an unwritable stdout returns a concise error for either format', t => {
  const descriptor = openSync(devNull,'r');
  t.after(()=>closeSync(descriptor));
  for (const flags of [[],['--report'],['--fit','rule']]) {
    const result = spawnSync(process.execPath,['cli.mjs',example,...flags],{
      cwd:new URL('../',import.meta.url), encoding:'utf8', timeout:5000,
      stdio:['ignore',descriptor,'pipe']
    });
    assert.equal(result.status,2);
    assert.equal(result.stderr.trim(),'Cannot write the output.');
  }
});
