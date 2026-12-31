const fs = require('fs');
const path = require('path');
const os = require('os');

function loadChromium() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE,
    'playwright-core',
    'playwright',
    path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@playwright', 'mcp', 'node_modules', 'playwright-core')
  ].filter(Boolean);

  for (const mod of candidates) {
    try {
      const pw = require(mod);
      if (pw && pw.chromium) return pw.chromium;
    } catch {}
  }
  throw new Error(
    'Playwright not found. Install it once with "npm install --no-save playwright-core" (and "npx playwright-core install chromium"), or set PLAYWRIGHT_CORE.'
  );
}

function findPlaywrightChromium() {
  const bundled = chromium.executablePath();
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  if (fs.existsSync(bundled)) return bundled;
  const bases = process.platform === 'win32'
    ? [path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright')]
    : process.platform === 'darwin'
      ? [path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')]
      : [path.join(os.homedir(), '.cache', 'ms-playwright')];

  for (const base of bases) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      const rels = [
        path.join('chrome-win64', 'chrome.exe'),
        path.join('chrome-win', 'chrome.exe'),
        path.join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        path.join('chrome-linux', 'chrome')
      ];
      for (const rel of rels) {
        const exe = path.join(base, d, rel);
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return undefined;
}

const chromium = loadChromium();
module.exports = { chromium, findPlaywrightChromium };
