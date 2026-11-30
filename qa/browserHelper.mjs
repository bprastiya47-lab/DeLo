import fs from 'node:fs';
import { chromium } from 'playwright-core';

const CANDIDATE_BROWSERS = {
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ],
};

export function resolveBrowserExecutable() {
  const fromEnv = process.env.CHROME_PATH || process.env.PLAYWRIGHT_CHROME_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const list = CANDIDATE_BROWSERS[process.platform] || CANDIDATE_BROWSERS.linux;
  for (const candidate of list) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

export async function launchBrowser(extraArgs = []) {
  const executablePath = resolveBrowserExecutable();
  const launchOpts = {
    headless: true,
    args: ['--no-sandbox', '--disable-gpu-sandbox', '--headless=new', ...extraArgs],
  };
  if (executablePath) {
    launchOpts.executablePath = executablePath;
  }
  return chromium.launch(launchOpts);
}
