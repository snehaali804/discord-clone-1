import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync, execSync } from 'child_process';

const REPO_ROOT = path.resolve('.');
const DESKTOP_DIR = path.join(process.env.USERPROFILE || 'C:\\Users\\PC', 'Desktop');
const PKG_NAME = 'DiscordClone_Portable_Windows_x64';
const RELEASE_DIR = path.join(DESKTOP_DIR, PKG_NAME);
const DESKTOP_ZIP = path.join(DESKTOP_DIR, `${PKG_NAME}.zip`);
const FINAL_PKG_DIR = path.join(REPO_ROOT, 'SUBMISSION_ASSETS', 'FINAL_PACKAGES');
const FINAL_PKG_ZIP = path.join(FINAL_PKG_DIR, `${PKG_NAME}.zip`);

const HOST_NODE_EXE = process.execPath;
const HOST_PG_ROOT = 'C:\\Program Files\\PostgreSQL\\18';

const EXCLUDED_PG_BIN_EXES = new Set([
  'stackbuilder.exe',
  'test_cloexec.exe',
  'testplug.dll',
  'ecpg.exe',
]);

const EXCLUDED_PG_LIB_DLLS = new Set([
  'plperl.dll',
  'plpython3.dll',
  'pltcl.dll',
  'bool_plperl.dll',
  'hstore_plperl.dll',
  'hstore_plpython3.dll',
  'jsonb_plperl.dll',
  'jsonb_plpython3.dll',
  'ltree_plpython3.dll',
  'system_stats.dll',
  'test_decoding.dll',
]);

function copyDirRecursive(src, dst, filterFn = null) {
  if (!fs.existsSync(dst)) fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (filterFn && !filterFn(s, entry)) continue;
    if (entry.isDirectory()) {
      copyDirRecursive(s, d, filterFn);
    } else if (entry.isSymbolicLink()) {
      const target = fs.realpathSync(s);
      if (fs.statSync(target).isDirectory()) {
        copyDirRecursive(target, d, filterFn);
      } else {
        fs.copyFileSync(target, d);
      }
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function resolvePackageDir(pkgName, fromDirs) {
  for (const dir of fromDirs) {
    let cur = dir;
    while (cur && cur.startsWith(REPO_ROOT)) {
      const candidate = path.join(cur, 'node_modules', ...pkgName.split('/'));
      if (fs.existsSync(path.join(candidate, 'package.json'))) {
        return fs.realpathSync(candidate);
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  const rootCandidate = path.join(REPO_ROOT, 'node_modules', ...pkgName.split('/'));
  if (fs.existsSync(path.join(rootCandidate, 'package.json'))) {
    return fs.realpathSync(rootCandidate);
  }
  return null;
}

function copyProdNodeModules(apiRoot, dstNodeModules) {
  const visited = new Map(); // realPath -> { targetRel }
  const queue = [];

  const apiPkg = JSON.parse(fs.readFileSync(path.join(apiRoot, 'package.json'), 'utf8'));
  const sharedPkgDir = path.join(REPO_ROOT, 'packages', 'shared');
  const sharedPkg = JSON.parse(fs.readFileSync(path.join(sharedPkgDir, 'package.json'), 'utf8'));

  // Always enqueue @discord-clone/api deps and @discord-clone/shared deps
  for (const dep of Object.keys(apiPkg.dependencies || {})) {
    queue.push({ name: dep, searchFrom: [apiRoot, REPO_ROOT], destParent: dstNodeModules });
  }
  for (const dep of Object.keys(sharedPkg.dependencies || {})) {
    queue.push({ name: dep, searchFrom: [sharedPkgDir, REPO_ROOT], destParent: dstNodeModules });
  }

  let copiedCount = 0;

  while (queue.length > 0) {
    const { name, searchFrom, destParent } = queue.shift();
    if (name === '@discord-clone/shared') {
      const targetShared = path.join(dstNodeModules, '@discord-clone', 'shared');
      if (!fs.existsSync(targetShared)) {
        fs.mkdirSync(targetShared, { recursive: true });
        fs.copyFileSync(path.join(sharedPkgDir, 'package.json'), path.join(targetShared, 'package.json'));
        copyDirRecursive(path.join(sharedPkgDir, 'dist'), path.join(targetShared, 'dist'));
        copiedCount++;
      }
      continue;
    }

    const srcDir = resolvePackageDir(name, searchFrom);
    if (!srcDir) {
      console.warn(`⚠️  Could not resolve optional/transitive package ${name}`);
      continue;
    }

    const pkgJson = JSON.parse(fs.readFileSync(path.join(srcDir, 'package.json'), 'utf8'));

    // Skip non-Windows platform optional packages cleanly
    if (Array.isArray(pkgJson.os) && !pkgJson.os.includes('win32')) continue;
    if (Array.isArray(pkgJson.cpu) && !pkgJson.cpu.includes('x64')) continue;

    const dstDir = path.join(destParent, ...name.split('/'));
    if (fs.existsSync(path.join(dstDir, 'package.json'))) continue;

    // Avoid duplicating exact same package version if already hoisted at dstNodeModules
    const topDst = path.join(dstNodeModules, ...name.split('/'));
    if (destParent !== dstNodeModules && fs.existsSync(path.join(topDst, 'package.json'))) {
      const existingVer = JSON.parse(fs.readFileSync(path.join(topDst, 'package.json'), 'utf8')).version;
      if (existingVer === pkgJson.version) continue;
    }

    copyDirRecursive(srcDir, dstDir, (_s, entry) => entry.name !== '.bin' && entry.name !== 'node_modules');
    copiedCount++;

    const nextDeps = {
      ...(pkgJson.dependencies || {}),
      ...(pkgJson.optionalDependencies || {}),
    };
    for (const subDep of Object.keys(nextDeps)) {
      // Check if srcDir had a nested node_modules override first
      const nestedCandidate = path.join(srcDir, 'node_modules', ...subDep.split('/'));
      const childDestParent = fs.existsSync(path.join(nestedCandidate, 'package.json'))
        ? path.join(dstDir, 'node_modules')
        : dstNodeModules;
      queue.push({
        name: subDep,
        searchFrom: [srcDir, REPO_ROOT],
        destParent: childDestParent,
      });
    }
  }

  // Copy generated Prisma 7 client (.prisma/client) + prisma driver runtime explicitly
  const dotPrismaSrc = path.join(REPO_ROOT, 'node_modules', '.prisma');
  if (!fs.existsSync(dotPrismaSrc)) {
    throw new Error('Missing generated node_modules/.prisma directory. Run prisma:generate first.');
  }
  copyDirRecursive(dotPrismaSrc, path.join(dstNodeModules, '.prisma'));

  return copiedCount;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

async function main() {
  console.log('\n=======================================================');
  console.log('📦 Building Discord Clone Portable Windows x64 Release');
  console.log('=======================================================\n');

  const commitSha = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
  const nodeVer = execFileSync(HOST_NODE_EXE, ['-v'], { encoding: 'utf8' }).trim();
  const pgVer = execFileSync(path.join(HOST_PG_ROOT, 'bin', 'postgres.exe'), ['--version'], {
    encoding: 'utf8',
  }).trim();

  console.log(`  Source Commit : ${commitSha}`);
  console.log(`  Bundled Node  : ${nodeVer}`);
  console.log(`  Bundled PG    : ${pgVer}`);

  // 1. Clean previous portable release directory contents & ZIPs (safe even if folder is open in Explorer)
  if (fs.existsSync(RELEASE_DIR)) {
    for (const entry of fs.readdirSync(RELEASE_DIR)) {
      fs.rmSync(path.join(RELEASE_DIR, entry), { recursive: true, force: true });
    }
  } else {
    fs.mkdirSync(RELEASE_DIR, { recursive: true });
  }
  if (fs.existsSync(DESKTOP_ZIP)) fs.unlinkSync(DESKTOP_ZIP);
  if (!fs.existsSync(FINAL_PKG_DIR)) fs.mkdirSync(FINAL_PKG_DIR, { recursive: true });
  if (fs.existsSync(FINAL_PKG_ZIP)) fs.unlinkSync(FINAL_PKG_ZIP);

  // 2. Copy top-level batch launchers & PowerShell launcher scripts
  const launcherSrcDir = path.join(REPO_ROOT, 'scripts', 'portable', 'launcher');
  for (const cmdFile of ['START_DISCORD_CLONE.cmd', 'STOP_DISCORD_CLONE.cmd', 'VERIFY_DISCORD_CLONE.cmd']) {
    fs.copyFileSync(path.join(launcherSrcDir, cmdFile), path.join(RELEASE_DIR, cmdFile));
  }
  fs.mkdirSync(path.join(RELEASE_DIR, 'launcher'), { recursive: true });
  for (const psFile of ['start.ps1', 'stop.ps1', 'verify.ps1']) {
    fs.copyFileSync(path.join(launcherSrcDir, psFile), path.join(RELEASE_DIR, 'launcher', psFile));
  }

  // 3. Copy compiled backend, frontend SPA, shared package, and production node_modules
  console.log('  📁 Packaging compiled app + production node_modules...');
  const apiSrc = path.join(REPO_ROOT, 'apps', 'api');
  const apiDst = path.join(RELEASE_DIR, 'app', 'api');
  fs.mkdirSync(path.join(apiDst, 'prisma'), { recursive: true });
  copyDirRecursive(path.join(apiSrc, 'dist'), path.join(apiDst, 'dist'));
  fs.copyFileSync(path.join(apiSrc, 'package.json'), path.join(apiDst, 'package.json'));
  fs.copyFileSync(path.join(apiSrc, 'prisma', 'schema.prisma'), path.join(apiDst, 'prisma', 'schema.prisma'));

  const pkgCount = copyProdNodeModules(apiSrc, path.join(apiDst, 'node_modules'));
  console.log(`  ✓ Copied ${pkgCount} production npm packages + @prisma/client + .prisma/client`);

  const webDst = path.join(RELEASE_DIR, 'app', 'web');
  fs.mkdirSync(webDst, { recursive: true });
  copyDirRecursive(path.join(REPO_ROOT, 'apps', 'web', 'dist'), path.join(webDst, 'dist'));
  fs.copyFileSync(path.join(REPO_ROOT, 'apps', 'web', 'package.json'), path.join(webDst, 'package.json'));

  const sharedDst = path.join(RELEASE_DIR, 'app', 'shared');
  fs.mkdirSync(sharedDst, { recursive: true });
  copyDirRecursive(path.join(REPO_ROOT, 'packages', 'shared', 'dist'), path.join(sharedDst, 'dist'));
  fs.copyFileSync(path.join(REPO_ROOT, 'packages', 'shared', 'package.json'), path.join(sharedDst, 'package.json'));

  // 4. Copy bundled Node.js 24 executable
  console.log('  ⚡ Bundling Node.js 24 Windows x64 runtime...');
  const nodeDstDir = path.join(RELEASE_DIR, 'runtime', 'node');
  fs.mkdirSync(nodeDstDir, { recursive: true });
  fs.copyFileSync(HOST_NODE_EXE, path.join(nodeDstDir, 'node.exe'));

  // 5. Copy bundled PostgreSQL 18 server, CLI binaries, DLLs, lib, share & VC++ app-local DLLs
  console.log('  🐘 Bundling PostgreSQL 18 Windows x64 runtime...');
  const pgDstDir = path.join(RELEASE_DIR, 'runtime', 'postgresql');
  const pgBinDst = path.join(pgDstDir, 'bin');
  const pgLibDst = path.join(pgDstDir, 'lib');
  const pgShareDst = path.join(pgDstDir, 'share');
  fs.mkdirSync(pgBinDst, { recursive: true });

  copyDirRecursive(path.join(HOST_PG_ROOT, 'bin'), pgBinDst, (_s, entry) => {
    const low = entry.name.toLowerCase();
    if (entry.isDirectory()) return false;
    if (low.startsWith('wx') || low.endsWith('.lib')) return false;
    if (EXCLUDED_PG_BIN_EXES.has(low)) return false;
    return low.endsWith('.exe') || low.endsWith('.dll');
  });

  // App-local Microsoft VC++ runtime DLLs needed by postgres.exe / icu*77.dll on virgin Windows installs
  for (const vcDll of ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll']) {
    const sysPath = path.join('C:\\Windows\\System32', vcDll);
    if (fs.existsSync(sysPath)) {
      fs.copyFileSync(sysPath, path.join(pgBinDst, vcDll));
    }
  }

  copyDirRecursive(path.join(HOST_PG_ROOT, 'lib'), pgLibDst, (_s, entry) => {
    const low = entry.name.toLowerCase();
    if (entry.isDirectory()) return false;
    if (EXCLUDED_PG_LIB_DLLS.has(low)) return false;
    return low.endsWith('.dll');
  });

  copyDirRecursive(path.join(HOST_PG_ROOT, 'share'), pgShareDst);

  // 6. Generate exact PostgreSQL DDL bootstrap/schema.sql from Prisma schema
  console.log('  📐 Generating versioned offline schema.sql via Prisma migrate diff...');
  const schemaSql = execSync(
    'npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script',
    { cwd: apiSrc, encoding: 'utf8' }
  );
  const bootstrapDir = path.join(RELEASE_DIR, 'bootstrap');
  fs.mkdirSync(bootstrapDir, { recursive: true });
  fs.writeFileSync(path.join(bootstrapDir, 'schema.sql'), schemaSql, 'utf8');
  fs.writeFileSync(
    path.join(bootstrapDir, 'version.json'),
    JSON.stringify(
      {
        application: 'Discord Clone — Full-Stack Communication & Productivity Platform',
        developer: 'Sneha Ali (The University of Faisalabad)',
        sourceCommit: commitSha,
        nodeVersion: nodeVer,
        postgresVersion: pgVer,
        prismaModels: 24,
        buildTimestamp: new Date().toISOString(),
        schemaBootstrap: 'bootstrap/schema.sql (Prisma 7 migrate diff -> PostgreSQL 18)',
      },
      null,
      2
    ),
    'utf8'
  );

  // 7. Package licenses & documentation
  const licDir = path.join(RELEASE_DIR, 'licenses');
  fs.mkdirSync(licDir, { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'LICENSE'), path.join(licDir, 'LICENSE_PROJECT.txt'));
  fs.copyFileSync(path.join(HOST_PG_ROOT, 'server_license.txt'), path.join(licDir, 'POSTGRESQL_LICENSE.txt'));
  fs.copyFileSync(
    path.join(HOST_PG_ROOT, 'commandlinetools_3rd_party_licenses.txt'),
    path.join(licDir, 'POSTGRESQL_3RD_PARTY.txt')
  );
  fs.writeFileSync(
    path.join(licDir, 'LICENSE_NODEJS.txt'),
    `Node.js ${nodeVer} (bundled runtime\\node\\node.exe)\nLicensed under the MIT License (OpenJS Foundation & Node.js contributors).\nFull text & bundled dependency notices: https://raw.githubusercontent.com/nodejs/node/${nodeVer}/LICENSE\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(licDir, 'MICROSOFT_VCREDIST_NOTICE.txt'),
    `App-local Microsoft Visual C++ Runtime Libraries\nFiles: vcruntime140.dll, vcruntime140_1.dll, msvcp140.dll (inside runtime\\postgresql\\bin\\)\nBundled per Microsoft Visual Studio Redistributable app-local deployment rules so PostgreSQL 18 executes cleanly on fresh Windows 10/11 systems without administrator installers.\n`,
    'utf8'
  );

  fs.writeFileSync(
    path.join(RELEASE_DIR, 'THIRD_PARTY_LICENSES.md'),
    `# Third-Party Software Notices\n\nThis self-contained portable edition bundles ONLY open-source and redistributable runtime components:\n\n- **Project Application Source:** MIT License (Copyright 2026 Sneha Ali) — \`licenses/LICENSE_PROJECT.txt\`\n- **Node.js ${nodeVer}:** MIT License — \`licenses/LICENSE_NODEJS.txt\`\n- **${pgVer} & Utilities:** PostgreSQL License — \`licenses/POSTGRESQL_LICENSE.txt\` & \`licenses/POSTGRESQL_3RD_PARTY.txt\`\n- **Microsoft VC++ App-Local Runtime DLLs:** Redistributable runtime DLLs for PostgreSQL binaries — \`licenses/MICROSOFT_VCREDIST_NOTICE.txt\`\n- **npm Production Dependencies:** Open-source packages under MIT, ISC, BSD, and Apache-2.0 licenses in \`app/api/node_modules/\`.\n`,
    'utf8'
  );

  const readmeStart = `=======================================================================
  DISCORD CLONE — PORTABLE WINDOWS x64 EDITION (NO INSTALL REQUIRED)
=======================================================================

Sole Student Developer : Sneha Ali (The University of Faisalabad)
Application URL        : http://127.0.0.1:8088/ (auto-adjusts if busy)
Demonstration Account  : sneha / demo1234  (Demonstration Only)

HOW TO LAUNCH (3 SIMPLE STEPS)
------------------------------
1. Extract this entire ZIP into any writable folder (e.g., Desktop).
   Do NOT run directly inside the un-extracted ZIP preview window.
2. Double-click START_DISCORD_CLONE.cmd.
3. Wait for [OK] checks; your default browser opens automatically.

FIRST-RUN INITIALIZATION
------------------------
On the first launch only, START_DISCORD_CLONE.cmd automatically creates
a local PostgreSQL 18 database cluster inside "data\\postgres\\", applies
all 24 database tables, and loads Sneha Ali's Pakistani student demo data.
Subsequent launches preserve every message, user, poll, and uploaded file!

OTHER COMMANDS
--------------
- STOP_DISCORD_CLONE.cmd   : Gracefully shuts down ONLY Discord Clone's
                             portable Node.js and PostgreSQL processes.
- VERIFY_DISCORD_CLONE.cmd : Tests live frontend, SPA routing, API, DB,
                             Socket.IO, authentication, and seeded data.

OFFLINE & EXTERNAL PROVIDERS
----------------------------
- All core messaging, DMs, Friends, Focus Rooms, Polls, Suggestions,
  Search, Attachments, Settings, Themes, and Local Demo AI Summaries
  work completely OFFLINE with zero internet connection.
- Translation uses public MyMemory when online, or built-in offline
  academic phrases when disconnected from the internet.
`;
  fs.writeFileSync(path.join(RELEASE_DIR, 'README_START_HERE.txt'), readmeStart.replace(/\n/g, '\r\n'), 'utf8');

  const docDir = path.join(RELEASE_DIR, 'documentation');
  fs.mkdirSync(docDir, { recursive: true });
  fs.writeFileSync(
    path.join(docDir, 'PORTABLE_USER_GUIDE.md'),
    `# Discord Clone Portable — User Guide\n\n1. Extract \`DiscordClone_Portable_Windows_x64.zip\` to a writable folder.\n2. Double-click \`START_DISCORD_CLONE.cmd\`.\n3. Sign in quickly on the landing screen using **Sneha Ali** (\`sneha\` / \`demo1234\`) or switch between seeded student accounts (\`hamza\`, \`fatima\`, etc.).\n4. Your messages, attachments (\`data/uploads/\`), Focus Room timers, and new registrations persist across restarts in \`data/\`.\n5. Run \`STOP_DISCORD_CLONE.cmd\` before deleting or relocating the folder to another drive.\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(docDir, 'TROUBLESHOOTING.md'),
    `# Portable Troubleshooting\n\n- **Port 8088 or 55434 already busy?** The launcher detects conflicts automatically and picks the next free loopback port on \`127.0.0.1\`, printing the active URL in the console.\n- **Running inside a read-only folder (e.g. C:\\\\Program Files)?** Move the extracted folder to Desktop, Documents, or \`D:\\\\DiscordClone\\\\\`.\n- **PostgreSQL startup error?** Inspect \`data/logs/postgres.log\`, \`data/logs/initdb.log\`, and \`data/logs/launcher.log\`. Existing cluster data is never deleted automatically.\n- **Moving folder to another drive/PC?** Run \`STOP_DISCORD_CLONE.cmd\`, copy/move the folder, and double-click \`START_DISCORD_CLONE.cmd\`.\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(docDir, 'RUNTIME_DETAILS.md'),
    `# Bundled Runtime Architecture\n\n- **Node.js:** ${nodeVer} (\`runtime/node/node.exe\`)\n- **PostgreSQL:** ${pgVer} (\`runtime/postgresql/\`), initialized with SCRAM-SHA-256 auth bound strictly to \`127.0.0.1\`\n- **Express + React SPA + Socket.IO:** Served over one local origin via \`PORTABLE_MODE=1\`\n- **Source Commit:** \`${commitSha}\`\n`,
    'utf8'
  );

  // 8. Verify bundled Node.js can load compiled API modules & Prisma Client completely isolated
  console.log('  🔍 Dry-checking bundled runtime module loading via bundled node.exe...');
  execFileSync(
    path.join(nodeDstDir, 'node.exe'),
    [
      '-e',
      [
        `const appMod = require(${JSON.stringify(path.join(apiDst, 'dist', 'app.js'))});`,
        `if (typeof appMod.createApp !== 'function') process.exit(2);`,
        `require(${JSON.stringify(path.join(apiDst, 'dist', 'database', 'seed-core.js'))});`,
        `require(${JSON.stringify(path.join(apiDst, 'dist', 'database', 'seed-rich.js'))});`,
        `console.log('Bundle load OK (app + seed-core + seed-rich + Prisma 7)');`,
      ].join(' '),
    ],
    {
      cwd: apiDst,
      env: {
        ...process.env,
        PORTABLE_MODE: '1',
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://postgres:dummy@127.0.0.1:55434/discord_clone',
        UPLOAD_DIR: path.join(RELEASE_DIR, 'data', 'uploads'),
      },
      stdio: 'inherit',
    }
  );
  // Remove empty data dir created by AttachmentService import dry-check so release ships clean without data/
  if (fs.existsSync(path.join(RELEASE_DIR, 'data'))) {
    fs.rmSync(path.join(RELEASE_DIR, 'data'), { recursive: true, force: true });
  }

  // 9. Security check: verify zero .env / .postgres_data / git credentials exist inside RELEASE_DIR
  const allFiles = walkFiles(RELEASE_DIR);
  for (const f of allFiles) {
    const base = path.basename(f).toLowerCase();
    if (base === '.env' || base === '.env.local' || base === 'portable.json' || base === 'pg_hba.conf') {
      throw new Error(`Security audit failed: forbidden file inside release: ${f}`);
    }
  }

  // 10. Write PORTABLE_FILE_MANIFEST.csv & SHA256_CHECKSUMS.txt BEFORE creating final ZIP
  let manifestCsv = 'RelativePath,SizeBytes,SHA256\n';
  for (const f of allFiles.sort()) {
    const rel = path.relative(RELEASE_DIR, f).replace(/\\/g, '/');
    const st = fs.statSync(f);
    manifestCsv += `"${rel}",${st.size},${sha256File(f)}\n`;
  }
  fs.writeFileSync(path.join(RELEASE_DIR, 'PORTABLE_FILE_MANIFEST.csv'), manifestCsv, 'utf8');

  const keyPaths = [
    'START_DISCORD_CLONE.cmd',
    'STOP_DISCORD_CLONE.cmd',
    'VERIFY_DISCORD_CLONE.cmd',
    'launcher/start.ps1',
    'launcher/stop.ps1',
    'launcher/verify.ps1',
    'bootstrap/schema.sql',
    'runtime/node/node.exe',
    'runtime/postgresql/bin/postgres.exe',
    'runtime/postgresql/bin/initdb.exe',
    'runtime/postgresql/bin/pg_ctl.exe',
    'runtime/postgresql/bin/psql.exe',
    'app/api/dist/server.js',
    'app/api/dist/bootstrap/portableSeed.js',
    'app/web/dist/index.html',
  ];
  let checksums = `# Discord Clone Portable Windows x64 — Key Artifact SHA-256 Checksums\n# Source Commit: ${commitSha}\n\n`;
  for (const kp of keyPaths) {
    checksums += `${sha256File(path.join(RELEASE_DIR, kp))}  ${kp}\n`;
  }
  fs.writeFileSync(path.join(RELEASE_DIR, 'SHA256_CHECKSUMS.txt'), checksums, 'utf8');

  const finalFiles = walkFiles(RELEASE_DIR);
  const totalBytes = finalFiles.reduce((acc, f) => acc + fs.statSync(f).size, 0);

  // 11. Build Desktop\DiscordClone_Portable_Windows_x64.zip cleanly via Python zipfile
  console.log(`  🗜️ Compressing ${finalFiles.length} files (${(totalBytes / (1024 * 1024)).toFixed(2)} MB extracted)...`);
  const pyZip = `
import os, zipfile
root = r"${RELEASE_DIR}"
out_zip = r"${DESKTOP_ZIP}"
parent = os.path.dirname(root)
with zipfile.ZipFile(out_zip, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for folder, _, files in os.walk(root):
        for f in sorted(files):
            full = os.path.join(folder, f)
            rel = os.path.relpath(full, parent).replace('\\\\', '/')
            zf.write(full, rel)
print('ZIP entries:', len(zipfile.ZipFile(out_zip).namelist()))
  `.trim();
  execFileSync('python', ['-c', pyZip], { stdio: 'inherit' });

  const zipSha = sha256File(DESKTOP_ZIP);
  const zipSize = fs.statSync(DESKTOP_ZIP).size;
  fs.copyFileSync(DESKTOP_ZIP, FINAL_PKG_ZIP);
  fs.copyFileSync(
    path.join(RELEASE_DIR, 'PORTABLE_FILE_MANIFEST.csv'),
    path.join(FINAL_PKG_DIR, 'PORTABLE_FILE_MANIFEST.csv')
  );
  fs.copyFileSync(
    path.join(RELEASE_DIR, 'THIRD_PARTY_LICENSES.md'),
    path.join(FINAL_PKG_DIR, 'THIRD_PARTY_LICENSES.md')
  );
  fs.writeFileSync(
    path.join(FINAL_PKG_DIR, 'SHA256_CHECKSUMS.txt'),
    `${checksums}\n${zipSha}  ${PKG_NAME}.zip\n`,
    'utf8'
  );

  console.log('\n=======================================================');
  console.log(`✅ Built Desktop Folder : ${RELEASE_DIR} (${finalFiles.length} files)`);
  console.log(`✅ Built Desktop ZIP    : ${DESKTOP_ZIP} (${(zipSize / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`✅ Copied Final Package : ${FINAL_PKG_ZIP}`);
  console.log(`🔑 ZIP SHA-256          : ${zipSha}`);
  console.log('=======================================================\n');
}

main().catch(err => {
  console.error('❌ Portable build failed:', err);
  process.exit(1);
});
