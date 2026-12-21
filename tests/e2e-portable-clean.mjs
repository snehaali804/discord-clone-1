import fs from 'fs';
import path from 'path';
import assert from 'assert';
import { execFileSync, spawn } from 'child_process';
import { chromium } from 'playwright';

const DESKTOP_ZIP = path.join(process.env.USERPROFILE || 'C:\\Users\\PC', 'Desktop', 'DiscordClone_Portable_Windows_x64.zip');
const QA_BASE = 'D:\\University Projects\\Discord Portable QA';
const QA_APP_DIR = path.join(QA_BASE, 'DiscordClone_Portable_Windows_x64');
const RELOCATED_BASE = 'D:\\University Projects\\Relocated App Copy';
const RELOCATED_APP_DIR = path.join(RELOCATED_BASE, 'DiscordClone_Portable_Windows_x64');

// Strictly minimal clean Windows PATH (no Node, no PostgreSQL, no npm, no Git, no XAMPP)
const CLEAN_ENV = {
  SystemRoot: process.env.SystemRoot || 'C:\\Windows',
  WINDIR: process.env.WINDIR || 'C:\\Windows',
  COMSPEC: process.env.COMSPEC || 'C:\\Windows\\System32\\cmd.exe',
  PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC',
  TEMP: process.env.TEMP || 'C:\\Windows\\Temp',
  TMP: process.env.TMP || 'C:\\Windows\\Temp',
  USERPROFILE: process.env.USERPROFILE || 'C:\\Users\\PC',
  HOMEDRIVE: process.env.HOMEDRIVE || 'C:',
  HOMEPATH: process.env.HOMEPATH || '\\Users\\PC',
  PROCESSOR_ARCHITECTURE: 'AMD64',
  PATH: 'C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\Wbem;C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
  PORTABLE_NO_PAUSE: '1',
  PORTABLE_NO_BROWSER: '1',
};

function runCmdClean(cmdLine, cwd) {
  return new Promise((resolve, reject) => {
    const tmpOut = path.join(path.dirname(cwd), `cmd-out-${Date.now()}-${Math.random().toString(16).slice(2)}.log`);
    const outFd = fs.openSync(tmpOut, 'w');
    const child = spawn('C:\\Windows\\System32\\cmd.exe', ['/d', '/c', cmdLine], {
      cwd,
      env: CLEAN_ENV,
      stdio: ['ignore', outFd, outFd],
      windowsHide: true,
    });
    child.on('error', err => {
      try { fs.closeSync(outFd); } catch {}
      reject(err);
    });
    child.on('exit', code => {
      try { fs.closeSync(outFd); } catch {}
      const output = fs.existsSync(tmpOut) ? fs.readFileSync(tmpOut, 'utf8') : '';
      try { fs.unlinkSync(tmpOut); } catch {}
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(`Command "${cmdLine}" exited with code ${code}\n${output}`));
      }
    });
  });
}

function assertCleanPathHasNoDevTools() {
  for (const tool of ['node', 'npm', 'postgres', 'psql', 'git']) {
    try {
      execFileSync('C:\\Windows\\System32\\where.exe', [tool], { env: CLEAN_ENV, stdio: 'ignore' });
      throw new Error(`Clean environment unexpectedly found "${tool}" in PATH!`);
    } catch (e) {
      if (e.message.includes('unexpectedly found')) throw e;
    }
  }
}

function checkOwnedProcessesCount(dirPrefix) {
  const escaped = dirPrefix.replace(/\\/g, '\\\\').toLowerCase();
  const out = execFileSync(
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.ToLowerInvariant().StartsWith('${escaped.replace(/'/g, "''")}') }).Count`,
    ],
    { env: CLEAN_ENV, encoding: 'utf8' }
  ).trim();
  return parseInt(out, 10);
}

function getTerminalProcessCounts() {
  const out = execFileSync(
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `@{ wt = @(Get-CimInstance Win32_Process -Filter "Name='WindowsTerminal.exe'").Count; oc = @(Get-CimInstance Win32_Process -Filter "Name='OpenConsole.exe'").Count } | ConvertTo-Json -Compress`,
    ],
    { env: CLEAN_ENV, encoding: 'utf8' }
  ).trim();
  return JSON.parse(out);
}

const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function main() {
  console.log('\n=======================================================');
  console.log('🧪 Clean Isolated Windows Portable Verification');
  console.log('=======================================================\n');

  assert(fs.existsSync(DESKTOP_ZIP), `Missing ZIP: ${DESKTOP_ZIP}`);
  assertCleanPathHasNoDevTools();
  console.log('✓ 1. Confirmed stripped PATH has zero global node/npm/postgres/psql/git');

  // Verify ZIP CRC integrity & extract independently onto D:\ path with spaces
  for (const dir of [QA_BASE, RELOCATED_BASE]) {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(QA_BASE, { recursive: true });

  const pyExtract = `
import zipfile
zf = zipfile.ZipFile(r"${DESKTOP_ZIP}", 'r')
bad = zf.testzip()
assert bad is None, f"Corrupt ZIP entry: {bad}"
zf.extractall(r"${QA_BASE}")
print(f"Extracted {len(zf.namelist())} entries cleanly")
  `.trim();
  const extractOut = execFileSync('python', ['-c', pyExtract], { encoding: 'utf8' }).trim();
  console.log(`✓ 2. ZIP integrity & extraction onto "${QA_BASE}" passed (${extractOut})`);

  // Execute 1st Launch via START_DISCORD_CLONE.cmd cleanly under CLEAN_ENV
  const termBase = getTerminalProcessCounts();
  console.log('⏳ 3. Running first-run START_DISCORD_CLONE.cmd (initdb + 24-table schema + demo seed)...');
  const startOut1 = await runCmdClean('START_DISCORD_CLONE.cmd', QA_APP_DIR);
  assert(startOut1.includes('STATUS: READY'), `Expected STATUS: READY, got:\n${startOut1}`);
  const termAfter1 = getTerminalProcessCounts();
  assert.strictEqual(termAfter1.wt, termBase.wt, 'Unexpected WindowsTerminal window spawned on 1st launch!');
  assert.strictEqual(termAfter1.oc, termBase.oc, 'Unexpected OpenConsole window spawned on 1st launch!');

  const pgPid1 = JSON.parse(fs.readFileSync(path.join(QA_APP_DIR, 'data', 'pids', 'postgres.pid'), 'utf8')).pid;
  const nodePid1 = JSON.parse(fs.readFileSync(path.join(QA_APP_DIR, 'data', 'pids', 'node.pid'), 'utf8')).pid;

  // Verify 2nd and 3rd invocations reuse exact existing PIDs and spawn 0 extra terminals
  const startOutReuse2 = await runCmdClean('START_DISCORD_CLONE.cmd', QA_APP_DIR);
  assert(startOutReuse2.includes('STATUS: READY'), startOutReuse2);
  const startOutReuse3 = await runCmdClean('START_DISCORD_CLONE.cmd', QA_APP_DIR);
  assert(startOutReuse3.includes('STATUS: READY'), startOutReuse3);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(QA_APP_DIR, 'data', 'pids', 'postgres.pid'), 'utf8')).pid, pgPid1);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(QA_APP_DIR, 'data', 'pids', 'node.pid'), 'utf8')).pid, nodePid1);
  const termAfter3 = getTerminalProcessCounts();
  assert.strictEqual(termAfter3.wt, termBase.wt, 'Unexpected WindowsTerminal window spawned on reuse launch!');
  assert.strictEqual(termAfter3.oc, termBase.oc, 'Unexpected OpenConsole window spawned on reuse launch!');
  console.log('✓ 3. First launch + 2nd/3rd reuse launches succeeded cleanly with 0 extra Windows Terminal windows!');

  const runtimeState = JSON.parse(
    fs.readFileSync(path.join(QA_APP_DIR, 'data', 'pids', 'runtime-state.json'), 'utf8')
  );
  const appUrl = runtimeState.appUrl.replace(/\/$/, '');
  console.log(`   Active URL: ${appUrl} (PostgreSQL port: ${runtimeState.pgPort})`);

  // Confirm Verify script passes on 1st launch
  const verifyOut1 = await runCmdClean('VERIFY_DISCORD_CLONE.cmd', QA_APP_DIR);
  assert(verifyOut1.includes('ALL CHECKS PASSED'), `Verify failed:\n${verifyOut1}`);
  console.log('✓ 4. VERIFY_DISCORD_CLONE.cmd passed (SPA, API, DB 24 tables, Socket.IO, Auth, Seeded data)');

  // Browser Offline E2E Verification via Playwright
  console.log('⏳ 5. Running offline-routed Playwright functional verification...');
  const browser = await chromium.launch({ headless: true });
  let attachmentUrl = '';
  const uniqueMsg = `Portable clean-env test message ${Date.now()}`;

  try {
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // Block all external internet URLs inside browser to prove core UI works offline
    await ctx1.route('**/*', route => {
      const u = route.request().url();
      if (u.startsWith('http://127.0.0.1:') || u.startsWith('http://localhost:') || u.startsWith('data:') || u.startsWith('blob:')) {
        return route.continue();
      }
      return route.abort();
    });

    const page1 = await ctx1.newPage();
    await page1.goto(appUrl, { waitUntil: 'domcontentloaded' });
    await page1.locator('input[type="text"], input[name*="email" i]').first().fill('sneha');
    await page1.locator('input[type="password"]').first().fill('demo1234');
    await page1.locator('button[type="submit"]').click();
    await page1.waitForSelector('textarea', { timeout: 12000 });
    await page1.locator('button', { hasText: 'general' }).first().click();
    await page1.locator('textarea').fill(uniqueMsg);
    await page1.locator('textarea').press('Enter');
    await page1.waitForSelector(`text="${uniqueMsg}"`, { timeout: 6000 });

    // Upload real image attachment & send
    const tmpImg = path.join(QA_BASE, 'qa-upload.png');
    fs.writeFileSync(tmpImg, Buffer.from(VALID_PNG_BASE64, 'base64'));
    const [fileChooser] = await Promise.all([
      page1.waitForEvent('filechooser'),
      page1.locator('button[title="Attach File or Image"]').click(),
    ]);
    await fileChooser.setFiles(tmpImg);
    await page1.waitForSelector('text="qa-upload.png"', { timeout: 6000 });
    await page1.locator('textarea').fill('Portable attachment check');
    await page1.locator('textarea').press('Enter');
    await page1.waitForSelector('text="Portable attachment check"', { timeout: 6000 });

    const imgEl = page1
      .locator('div[id^="msg-"]', { hasText: 'Portable attachment check' })
      .locator('img[src*="/api/attachments/"]')
      .first();
    await imgEl.waitFor({ state: 'visible', timeout: 5000 });
    attachmentUrl = (await imgEl.getAttribute('src')) || '';
    assert(attachmentUrl.includes('/api/attachments/'), `Unexpected attachment src: ${attachmentUrl}`);

    // Real-time Socket.IO multi-user check with Hamza
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx2.route('**/*', route => {
      const u = route.request().url();
      return (u.startsWith('http://127.0.0.1:') || u.startsWith('http://localhost:') || u.startsWith('data:') || u.startsWith('blob:'))
        ? route.continue()
        : route.abort();
    });
    const page2 = await ctx2.newPage();
    await page2.goto(appUrl, { waitUntil: 'networkidle' });
    await page2.click('text="Hamza Ahmed"');
    await page2.waitForSelector('text="TUF Study Hub"', { timeout: 10000 });
    await page2.click('text="general"');
    await page2.waitForSelector('textarea', { timeout: 10000 });
    await page2.waitForTimeout(500);
    const rtMsg = `SocketIO live check ${Date.now()}`;
    await page2.locator('textarea').fill(rtMsg);
    await page2.locator('textarea').press('Enter');
    await page1.waitForSelector(`text="${rtMsg}"`, { timeout: 6000 });
    await page2.waitForSelector(`text="${rtMsg}"`, { timeout: 6000 });
    await ctx2.close();

    // Anonymous Poll verification
    const pollMsg = page1.locator('div[id^="msg-"]', { hasText: 'Which productivity feature should we demonstrate first' }).first();
    await pollMsg.waitFor({ state: 'visible', timeout: 5000 });

    // Translation verification (exact local dictionary academic phrase or MyMemory)
    await page1.locator('textarea').fill('did anyone finish the database part?');
    await page1.locator('textarea').press('Enter');
    const dictMsg = page1.locator('div[id^="msg-"]', { hasText: 'did anyone finish the database part?' }).first();
    await dictMsg.waitFor({ state: 'visible', timeout: 5000 });
    await dictMsg.hover();
    await dictMsg.locator('button[title^="Translate to"]').click();
    await page1.waitForSelector('text=/کیا کسی نے ڈیٹا بیس کا حصہ مکمل کیا/', { timeout: 8000 });

    // AI Chat Assistant local demonstration summary
    await page1.click('button:has-text("AI Summary")');
    await page1.click('button:has-text("Generate Summary")');
    await page1.waitForSelector('text=/Key Discussion Points/', { timeout: 8000 });
    await page1.keyboard.press('Escape');

    // Search bar check
    const searchInput = page1.locator('input[placeholder="Search messages..."]').first();
    await searchInput.fill('Portable attachment check');
    await searchInput.press('Enter');
    await page1.waitForSelector('text=/Portable attachment check/', { timeout: 6000 });
    await page1.keyboard.press('Escape');

    // Suggestions modal check
    await page1.locator('button', { hasText: 'TUF Study Hub' }).first().click();
    await page1.click('button:has-text("Server Suggestions")');
    await page1.waitForSelector('text=/AMOLED/', { timeout: 5000 });
    await page1.keyboard.press('Escape');

    // Focus Room check
    await page1.locator('button', { hasText: 'Exam Focus' }).first().click();
    await page1.waitForSelector('text=/Participants in Focus/', { timeout: 5000 });

    // Friends, DM & Group DM check
    await page1.click('button[title="Direct Messages"]');
    await page1.waitForSelector('text="Friends"', { timeout: 5000 });
    await page1.locator('button', { hasText: 'Hamza Ahmed' }).first().click();
    await page1.waitForSelector('text=/biryani|uni|FYP/i', { timeout: 6000 });
    await page1.locator('button', { hasText: 'FYP Squad (TUF)' }).first().click();
    await page1.waitForSelector('text="Created this FYP Squad group chat for quick daily standups!"', { timeout: 5000 });

    // SPA deep-link browser refresh check
    await page1.reload({ waitUntil: 'domcontentloaded' });
    await page1.waitForSelector('text="FYP Squad (TUF)"', { timeout: 8000 });
    await ctx1.close();
    console.log('✓ 5. Offline Playwright E2E checks passed (Login, Messaging, Attachment, Socket.IO, AI, Search, Suggestions, Focus, DM, Group DM, SPA Refresh)');
  } finally {
    await browser.close();
  }

  // Stop portable services cleanly and confirm zero orphaned processes
  const stopOut = await runCmdClean('STOP_DISCORD_CLONE.cmd', QA_APP_DIR);
  assert(stopOut.includes('Stopped portable Node.js') || stopOut.includes('already stopped'), stopOut);
  assert.strictEqual(checkOwnedProcessesCount(QA_APP_DIR), 0, 'Orphaned processes left after STOP!');
  console.log('✓ 6. STOP_DISCORD_CLONE.cmd shut down Node & PostgreSQL cleanly (0 orphaned processes)');

  // Relocate ENTIRE folder with data/postgres + data/uploads to a different path with spaces!
  fs.mkdirSync(RELOCATED_BASE, { recursive: true });
  fs.renameSync(QA_APP_DIR, RELOCATED_APP_DIR);
  console.log(`✓ 7. Relocated portable app folder cleanly to "${RELOCATED_APP_DIR}"`);

  // Second Launch from relocated directory
  const startOut2 = await runCmdClean('START_DISCORD_CLONE.cmd', RELOCATED_APP_DIR);
  assert(startOut2.includes('existing data preserved'), `Expected existing data preserved, got:\n${startOut2}`);
  assert(startOut2.includes('STATUS: READY'), startOut2);
  console.log('✓ 8. Second launch after relocation succeeded immediately & preserved PostgreSQL cluster!');

  const verifyOut2 = await runCmdClean('VERIFY_DISCORD_CLONE.cmd', RELOCATED_APP_DIR);
  assert(verifyOut2.includes('ALL CHECKS PASSED'), verifyOut2);

  // Confirm user message & attachment STILL exist via Playwright on relocated instance!
  const browser2 = await chromium.launch({ headless: true });
  try {
    const ctxPersist = await browser2.newContext({ viewport: { width: 1440, height: 900 } });
    const pagePersist = await ctxPersist.newPage();
    await pagePersist.goto(appUrl, { waitUntil: 'domcontentloaded' });
    await pagePersist.locator('input[type="text"], input[name*="email" i]').first().fill('sneha');
    await pagePersist.locator('input[type="password"]').first().fill('demo1234');
    await pagePersist.locator('button[type="submit"]').click();
    await pagePersist.waitForSelector('textarea', { timeout: 12000 });
    await pagePersist.waitForSelector(`text="${uniqueMsg}"`, { timeout: 6000 });

    const attResp = await pagePersist.request.get(`${appUrl}${attachmentUrl}`);
    assert.strictEqual(attResp.status(), 200, `Expected persisted attachment HTTP 200, got ${attResp.status()}`);
    await ctxPersist.close();
    console.log('✓ 9. Verified saved messages & uploaded attachment persisted intact across restart + relocation!');
  } finally {
    await browser2.close();
  }

  // Final Stop & QA Cleanup
  await runCmdClean('STOP_DISCORD_CLONE.cmd', RELOCATED_APP_DIR);
  assert.strictEqual(checkOwnedProcessesCount(RELOCATED_APP_DIR), 0, 'Orphaned processes left after final STOP!');
  console.log('✓ 10. Final STOP_DISCORD_CLONE.cmd verified clean (0 orphaned processes)');

  fs.rmSync(QA_BASE, { recursive: true, force: true });
  fs.rmSync(RELOCATED_BASE, { recursive: true, force: true });
  console.log('\n🎉 ALL CLEAN PORTABLE PACKAGING VERIFICATION GATES PASSED!\n');
}

main().catch(async err => {
  console.error('❌ Portable QA failed:', err);
  try { await runCmdClean('STOP_DISCORD_CLONE.cmd', QA_APP_DIR); } catch {}
  try { await runCmdClean('STOP_DISCORD_CLONE.cmd', RELOCATED_APP_DIR); } catch {}
  process.exit(1);
});
