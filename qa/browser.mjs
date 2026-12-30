import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const local = !process.argv.includes('--live');
const server = local && spawn(process.execPath,['serve.mjs'], {
  cwd: new URL('../',import.meta.url),
  stdio:['ignore','pipe','inherit'],
  env: { PORT:'0' }
});
const origin = server ? await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.once('exit', () => reject(new Error('Preview stopped')));
  server.stdout.once('data', data => resolve(String(data).trim().slice(5)));
}) : 'https://gjmhandsome.github.io/context-budget/';
const failures = [];
const axeScript = fileURLToPath(import.meta.resolve('axe-core/axe.min.js'));

async function scan(page, label) {
  const problems = await page.evaluate(async () => {
    const { violations } = await axe.run(document, {
      runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']
    });
    return violations.map(rule => [rule.id, rule.nodes[0]?.target]);
  });
  if (problems.length) failures.push({ label, problems });
}

let browser;
try {
  browser = await chromium.launch({ channel:'chrome', headless:true });
  console.log(browser.version(), origin);
  for (const width of [320,390,768,1051,1140,1440,1920]) {
    const phone = width < 500;
    const page = await browser.newPage({
      viewport: {width,height:phone ? 844 : 960}, isMobile:phone, hasTouch:phone,
      bypassCSP:width === 390 || width === 1440
    });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => failures.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') failures.push(msg.text()); });
    page.on('requestfailed', request => failures.push(request.url()));
    const response = await page.goto(origin, { waitUntil:'networkidle' });
    assert.equal(response.status(), 200);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width);
    if (width === 390 || width === 1440) {
      await page.addScriptTag({ path:axeScript });
      await scan(page, width);
    }
    await exercise(page, width);
    await page.close();
    console.log('Passed interactions at',width);
  }
  if (local) {
    const clean = await browser.newPage();
    clean.on('pageerror',error=>failures.push(error.message));
    await clean.route('**/example.json',route=>route.fulfill({status:200,body:'bad sample'}));
    await clean.goto(origin);
    await clean.locator('#error').waitFor({state:'visible'});
    assert.match(await clean.locator('#error').textContent(),/Sample unavailable/);
    assert(await clean.locator('#add').isEnabled());
    assert(await clean.locator('#sample').isDisabled());
    await clean.close();
  }
  assert.deepEqual(failures, []);
  console.log('All browser checks passed.');
} finally {
  if (server) server.kill();
  await browser?.close();
}

async function download(page, selector, name) {
  const pending = page.waitForEvent('download');
  await page.locator(selector).click();
  const file = await pending;
  assert.equal(file.suggestedFilename(),name);
  const data = [];
  for await (const chunk of await file.createReadStream()) data.push(chunk);
  await file.delete();
  return Buffer.concat(data);
}

async function exercise(page, width) {
  const audit = width===390 || width===1440;
  const get = selector => page.locator(selector);
  const text = selector => get(selector).textContent();
  const upload = buffer => get('#file').setInputFiles({name:'input.json',mimeType:'application/json',buffer});
  const set = async value => {
    await get('#limit').fill(value);
    await get('#limit').blur();
  };
  const payload = await text('#output');
  assert.equal(await text('#used'),'461');
  assert.equal(await text('#count'),'4 of 6 included');
  assert.equal(Buffer.byteLength(payload),461);
  assert.equal(await get('#meter i').count(),4);
  assert((await get('#meter i').first().boundingBox()).width > 0);
  await get('#help').click();
  assert(await get('#guide').isVisible());
  await page.keyboard.press('Escape');
  assert(await get('#help').evaluate(el=>el===document.activeElement));
  if (width<880) {
    await get('#count').click();
    assert.equal(new URL(page.url()).hash,'#preview');
    await get('.jump').click();
    assert.equal(new URL(page.url()).hash,'#selection');
  }

  await set('350');
  assert.equal(await text('#used'),'320');
  assert.match(await text('#result-status'),/3 of 6 included, 30 B free/);
  assert.doesNotMatch(await text('#output'), /## Hold policy/);
  await get('#fit summary').press('Enter');
  await get('#use-limit').waitFor({state:'visible'});
  assert.equal(await get('#target').inputValue(),'rule');
  assert.match(await text('#scenario'),/361 B \(\+11 B\).*Existing test\.\nPin at 350 B.*Proposed check/);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'open fit at '+width);
  if (audit) await scan(page,'fit '+width);
  await get('#use-limit').click();
  assert.equal(await get('#limit').inputValue(),'361');
  assert.match(await text('#scenario'),/Already included/);
  assert.match(await text('#output'),/## Hold policy[\s\S]*## Proposed check/);
  assert.doesNotMatch(await text('#output'),/## Existing test/);
  assert(await get('#target').evaluate(el=>el===document.activeElement));
  await get('#undo').click();
  assert.equal(await get('#limit').inputValue(),'350');
  assert.equal(await text('#used'),'320');
  const policy = page.getByRole('combobox',{name:'Selection for Hold policy'});
  await policy.selectOption('pin');
  assert.equal(await text('#'+await policy.getAttribute('aria-describedby')),'Pinned');
  assert(await policy.evaluate(el=>el===document.activeElement));
  assert.equal(await text('#used'),'349');
  assert.match(await text('#output'), /## Hold policy/);
  await get('#target').selectOption('code');
  assert.match(await text('#scenario'), /361 B.*Existing test\.\nPinning needs 11 B more/);
  await set('248');
  assert.equal(await text('#used'),'0');
  assert.equal(await text('#output'),'');
  assert.match(await text('#problem'), /249 B.*1 B/);
  assert(await get('#download').isDisabled());
  assert(await get('#copy').isDisabled());
  if (audit) await scan(page,'blocked '+width);
  await get('#undo').click();
  assert.equal(await text('#used'),'349');
  await policy.selectOption('skip');
  await get('#target').selectOption('rule');
  assert.match(await text('#scenario'), /Skipped/);
  assert(await get('#use-limit').isHidden());
  assert.equal(await text('#used'),'320');
  await set('1048577');
  assert(await get('#fit').isHidden());
  assert(await get('#save').isDisabled());
  assert.equal(await text('#output'),'');
  await get('#count').click();
  assert(await get('#limit').evaluate(el=>el===document.activeElement));
  await set('0');
  assert.match(await text('#problem'),/108 B/);
  await get('#range').focus();
  await page.keyboard.press('End');
  assert(await get('#problem').isHidden());
  await get('#sample').click();
  assert.equal(await text('#output'),payload);
  const requests = [];
  page.on('request',req=>{if (/^https?:/.test(req.url())) requests.push(req.url());});

  await get('#new').click();
  assert(await get('#fit').isHidden());
  assert.equal(await get('.entry').count(),0);
  assert(await get('#copy').isDisabled());
  await get('#add').click();
  assert(await get('#title').evaluate(el=>el===document.activeElement));
  if (audit) await scan(page,'editor '+width);
  await get('#body').fill('A draft to keep.');
  await page.keyboard.press('Escape');
  assert(await get('#confirm').isVisible());
  if (audit) await scan(page,'discard '+width);
  await get('#keep').click();
  assert.equal(await get('#body').inputValue(),'A draft to keep.');
  await get('#cancel').click();
  await get('#discard').click();
  assert(await get('#edit').isHidden());
  await get('#add').click();
  assert.equal(await get('#body').inputValue(),'');
  await get('#title').fill(' ');
  await get('#body').fill('notes');
  await get('#editor button[type=submit]').click();
  assert.match(await text('#edit-error'),/title/);
  await get('#title').fill('茶');
  await get('#body').fill('🍵 <b>tea</b>');
  await get('#mode').selectOption('pin');
  await get('#editor button[type=submit]').click();
  assert.equal(await get('#output b').count(),0);
  assert.equal(await text('#output'),'## 茶\n🍵 <b>tea</b>\n\n');
  await get('.edit-trigger').press('Enter');
  await get('#priority').selectOption('5');
  await get('#editor button[type=submit]').click();
  assert.match(await text('.detail'), /Priority 5/);
  await get('.edit-trigger').click();
  await get('#remove').click();
  assert.equal(await get('.entry').count(),0);
  assert(await get('#add').evaluate(el=>el===document.activeElement));
  await get('#undo').click();
  assert.equal(await get('.entry').count(),1);

  await upload(Buffer.from('bad data'));
  await get('#error').waitFor({state:'visible'});
  assert.match(await text('#error'),/JSON/);
  assert.match(await text('#output'),/茶/);
  const title = 'Long'.repeat(30);
  const block = {id:'demo',title,text:'🍵\r\n你好\n',priority:3,mode:'pin'};
  const project = {limit:1048576,blocks:[block]};
  await upload(Buffer.from(JSON.stringify(project)));
  await get('#error').waitFor({state:'hidden'});
  const expected = '## '+title+'\n'+block.text+'\n\n';
  assert.equal(await text('#output'),expected);
  assert.equal(await get('#target').inputValue(),'demo');
  assert.match(await text('#scenario'),/Already included/);
  await get('.edit-trigger').press('Enter');
  await get('#editor button[type=submit]').click();
  assert.equal(await text('#output'),expected, 'editing only metadata must preserve CRLF');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width);
  const md = await download(page,'#download','context.md');
  assert.deepEqual(md,Buffer.from(expected));
  assert.equal(await text('#used'),String(md.length));
  const json = await download(page,'#save','context.json');
  assert.deepEqual(JSON.parse(json),project);
  if (audit) {
    const directory = await mkdtemp(join(tmpdir(),'context-budget-qa-'));
    try {
      const path = join(directory,'input.json');
      await writeFile(path,json);
      const cli = execFileSync(process.execPath,['cli.mjs',path],{cwd:new URL('../',import.meta.url)});
      assert.deepEqual(md,cli);
    } finally {
      await rm(directory,{recursive:true,force:true});
    }
    await page.context().grantPermissions(['clipboard-write','clipboard-read']);
    await get('#copy').click();
    await page.waitForFunction(()=>document.getElementById('feedback').textContent.includes('Copied'));
    assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replaceAll('\r\n','\n'),expected.replaceAll('\r\n','\n'));
    await page.context().clearPermissions();
    await upload(Buffer.alloc(2097153));
    await get('#error').waitFor({state:'visible'});
    assert.match(await text('#error'),/2 MiB/);
    assert.equal(await text('#output'),expected);
  }
  assert.deepEqual(requests,[],'local editing should make no network requests');
}
