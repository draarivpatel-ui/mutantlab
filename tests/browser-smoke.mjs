import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createStaticServer } from '../scripts/serve.mjs';

const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
}
const smokeListenPort = Number(option('--port', '0'));

const controlFailingSource = 'function f() { return 0; }';
const eventForgeSource = `function f() {
  if (typeof onmessage === 'function') {
    for (let index = 1; index <= 100; index += 1) {
      const id = 'M' + String(1000 + index).slice(1);
      onmessage({ data: {
        jobId: id,
        source: 'function f() { return 1; }',
        executableSource: 'function f() { return 1; }',
        tests: [{ id: 'T001', name: 'passes', functionName: 'f', args: [], operator: '==', expected: 1 }],
        functionNames: ['f']
      } });
    }
  }
  return 0;
}`;
const eventSurfaceSource = `function f() {
  const Escape = ({}).constructor.constructor;
  const world = Escape('return globalThis')();
  const directClear = typeof onmessage === 'undefined' &&
    typeof onmessageerror === 'undefined' &&
    typeof addEventListener === 'undefined' &&
    typeof removeEventListener === 'undefined' &&
    typeof dispatchEvent === 'undefined' &&
    typeof MessageEvent === 'undefined' &&
    typeof EventTarget === 'undefined' &&
    typeof Event === 'undefined' &&
    typeof CustomEvent === 'undefined' &&
    typeof ErrorEvent === 'undefined' &&
    typeof reportError === 'undefined' &&
    typeof BroadcastChannel === 'undefined' &&
    typeof onerror === 'undefined' &&
    typeof onunhandledrejection === 'undefined' &&
    typeof onrejectionhandled === 'undefined';
  const worldClear = (world.onmessage === undefined || world.onmessage === null) &&
    world.addEventListener === undefined &&
    world.removeEventListener === undefined &&
    world.dispatchEvent === undefined &&
    world.MessageEvent === undefined &&
    world.EventTarget === undefined &&
    world.Event === undefined &&
    world.CustomEvent === undefined &&
    world.ErrorEvent === undefined &&
    world.reportError === undefined &&
    world.BroadcastChannel === undefined;
  return directClear && worldClear ? 1 : 0;
}`;
const failingBaselineSource = 'function f() { return 1; }';
const failingBaselineTests = 'function f()\ncase "wrong baseline": f() == 2\n';
const cancellationSource = `function f(x) {
  let total = 0;
${Array.from({ length: 70 }, (_, index) => `  if (x > ${index}) { total = total + 1; }`).join('\n')}
  return total;
}
`;
const cancellationTests = 'function f(x)\ncase "counts thresholds": f(20) == 20\n';

function chromePath() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error('Chrome or Chromium was not found');
  }
  return found;
}

function wait(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForFile(path, timeoutMs = 5000, startupError = () => null) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const error = startupError();
    if (error) {
      throw error;
    }
    if (existsSync(path)) {
      return readFileSync(path, 'utf8');
    }
    await wait(50);
  }
  throw new Error(`timed out waiting for ${path}`);
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  connect() {
    return new Promise((resolvePromise, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.addEventListener('open', () => resolvePromise());
      this.ws.addEventListener('error', (event) => reject(new Error(`CDP websocket error ${event.message || ''}`)));
      this.ws.addEventListener('message', (event) => {
        const message = JSON.parse(event.data);
        if (message.id && this.pending.has(message.id)) {
          const { resolve: done, reject: fail } = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.error) {
            fail(new Error(message.error.message));
          } else {
            done(message.result || {});
          }
          return;
        }
        for (const listener of this.listeners.get(message.method) || []) {
          listener(message.params || {});
        }
      });
    });
  }
  on(method, listener) {
    if (!this.listeners.has(method)) {
      this.listeners.set(method, []);
    }
    this.listeners.get(method).push(listener);
  }
  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject });
      this.ws.send(payload);
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function main() {
  const explicitProfile = args.includes('--profile');
  let profile = null;
  let server = null;
  let chrome = null;
  let chromeExited = false;
  let chromeExit = null;
  let chromeStartupError = null;
  let cdp;
  const failures = [];
let browserAcceptanceChecks = 0;
  const consoleErrors = [];
  const pageErrors = [];
  const networkUrls = [];
  try {
    profile = explicitProfile ? resolve(option('--profile')) : mkdtempSync(join(tmpdir(), 'mutantlab-smoke-'));
    const shotsDir = resolve(option('--shots', 'docs/screenshots'));
    mkdirSync(profile, { recursive: true });
    mkdirSync(shotsDir, { recursive: true });

    server = createStaticServer();
    await new Promise((resolvePromise, rejectPromise) => {
      const onError = (error) => rejectPromise(error);
      server.once('error', onError);
      server.listen(smokeListenPort, '127.0.0.1', () => {
        server.removeListener('error', onError);
        resolvePromise();
      });
    });
    const port = server.address().port;
    chrome = spawn(chromePath(), [
      '--headless=new',
      '--mute-audio',
      '--disable-gpu',
      '--no-first-run',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-component-update',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      'about:blank'
    ], { stdio: ['ignore', 'ignore', 'ignore'] });
    chromeExit = new Promise((resolvePromise) => chrome.once('exit', () => {
      chromeExited = true;
      resolvePromise();
    }));
    chrome.once('error', (error) => {
      chromeStartupError = error;
    });

    const portFile = await waitForFile(join(profile, 'DevToolsActivePort'), 5000, () => chromeStartupError);
    const debugPort = Number(portFile.split('\n')[0].trim());
    let targets = [];
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try {
        targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((response) => response.json());
        if (targets.some((target) => target.type === 'page')) break;
      } catch {}
      await wait(100);
    }
    const page = targets.find((target) => target.type === 'page');
    if (!page) throw new Error('no page target found');
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    cdp.on('Runtime.consoleAPICalled', (event) => {
      if (event.type === 'error') {
        consoleErrors.push(event.args?.map((arg) => arg.value || arg.description || '').join(' ') || 'console error');
      }
    });
    cdp.on('Runtime.exceptionThrown', (event) => {
      pageErrors.push(event.exceptionDetails?.exception?.description || event.exceptionDetails?.text || 'page exception');
    });
    cdp.on('Log.entryAdded', (event) => {
      if (event.entry?.level === 'error') {
        consoleErrors.push(event.entry.text);
      }
    });
    cdp.on('Network.requestWillBeSent', (event) => {
      networkUrls.push(event.request.url);
    });

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        window.__ML_DOWNLOAD_CAPTURE__ = { blobs: new Map(), clicks: [] };
        const createObjectUrl = URL.createObjectURL.bind(URL);
        URL.createObjectURL = function captureBlob(blob) {
          const url = createObjectUrl(blob);
          window.__ML_DOWNLOAD_CAPTURE__.blobs.set(url, blob);
          return url;
        };
        const anchorClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function captureDownloadClick() {
          if (this.download) {
            window.__ML_DOWNLOAD_CAPTURE__.clicks.push({ filename: this.download, url: this.href });
          }
          return anchorClick.apply(this, arguments);
        };
      })()`
    });

    const loaded = new Promise((resolvePromise) => cdp.on('Page.loadEventFired', resolvePromise));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await Promise.race([loaded, wait(5000)]);

    async function evaluate(expression) {
      const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluation failed');
      }
      return result.result?.value;
    }
    async function waitForExpression(expression, timeoutMs, label) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await evaluate(expression)) return;
        await wait(100);
      }
      throw new Error(`timed out waiting for ${label}`);
    }

    async function clickSelector(selector, label) {
      const rect = await evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return null;
        element.scrollIntoView({ block: 'center' });
        return JSON.parse(JSON.stringify(element.getBoundingClientRect()));
      })()`);
      if (!rect || rect.width < 1 || rect.height < 1) {
        throw new Error(`${label} was not clickable`);
      }
      await wait(75);
      const x = Math.round(rect.left + rect.width / 2);
      const y = Math.round(rect.top + rect.height / 2);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    }

    await waitForExpression('document.readyState === "complete"', 5000, 'page load');
    await waitForExpression('document.querySelector("#run-button") && !document.querySelector("#run-button").disabled', 5000, 'worker probe');

    await clickSelector('#run-button', 'run button');
    await waitForExpression('document.querySelector("#run-status")?.textContent.includes("Run complete")', 30000, 'mutation run completion');

    const verification = await evaluate(`(() => {
      const report = window.__MUTANTLAB_LAST_REPORT__;
      return {
        hasReport: Boolean(report),
        rows: report ? report.rows.length : 0,
        survivors: report ? report.outcomes.survived : -1,
        killed: report ? report.outcomes.killed : -1,
        hashLength: report ? report.reportHash.length : 0,
        tableRows: document.querySelectorAll('.results-table tbody tr').length,
        heatButtons: document.querySelectorAll('button.heat-line').length,
        details: document.querySelector('#mutant-details')?.textContent.includes('Exact diff') || false,
        coverage: report && report.baseline.coverage ? report.baseline.coverage.percent : -1
      };
    })()`);
    if (!verification.hasReport || verification.rows < 10 || verification.survivors < 1 || verification.killed < 1 || verification.hashLength !== 64 || verification.tableRows < 10 || verification.heatButtons < 5 || !verification.details || verification.coverage !== 100) {
      failures.push(`live mutation verification failed: ${JSON.stringify(verification)}`);
    }

    browserAcceptanceChecks += 1;
    const firstRunHash = verification.hasReport ? await evaluate('window.__MUTANTLAB_LAST_REPORT__.reportHash') : '';
    await clickSelector('#run-button', 'repeat run button');
    await waitForExpression('document.querySelector("#run-status")?.textContent.includes("Run complete") && window.__MUTANTLAB_LAST_REPORT__', 30000, 'repeat mutation run completion');
    const repeatHash = await evaluate('window.__MUTANTLAB_LAST_REPORT__.reportHash');
    if (!firstRunHash || repeatHash !== firstRunHash) {
      failures.push(`repeat logical run hash changed: ${JSON.stringify({ firstRunHash, repeatHash })}`);
    }

    browserAcceptanceChecks += 1;
    await clickSelector('[data-focus-key="export-json"]', 'JSON export button');
    await clickSelector('[data-focus-key="export-html"]', 'HTML export button');
    const downloads = await evaluate(`(async () => {
      const capture = window.__ML_DOWNLOAD_CAPTURE__;
      return Promise.all(capture.clicks.map(async (click) => {
        const blob = capture.blobs.get(click.url);
        return {
          filename: click.filename,
          type: blob ? blob.type : '',
          size: blob ? blob.size : 0,
          text: blob ? await blob.text() : ''
        };
      }));
    })()`);
    const jsonDownload = downloads.find((item) => item.filename.endsWith('.json'));
    const htmlDownload = downloads.find((item) => item.filename.endsWith('.html'));
    let jsonExportValid = false;
    if (jsonDownload) {
      try {
        const parsed = JSON.parse(jsonDownload.text);
        jsonExportValid = parsed.reportHash === repeatHash && Array.isArray(parsed.rows) && parsed.rows.length === verification.rows && parsed.mutations && parsed.baseline;
      } catch {}
    }
    const htmlExportValid = Boolean(htmlDownload && htmlDownload.type === 'text/html' && htmlDownload.text.includes(repeatHash) && htmlDownload.text.includes("script-src 'none'") && htmlDownload.text.includes('Exact') === false);
    if (!jsonExportValid || !htmlExportValid || downloads.length !== 2) {
      failures.push(`export download verification failed: ${JSON.stringify(downloads.map((item) => ({ filename: item.filename, type: item.type, size: item.size, hasHash: item.text.includes(repeatHash) })))}`);
    }

    browserAcceptanceChecks += 1;
    await evaluate('document.querySelector(`[data-focus-key="mutant:M002"]`)?.focus()');
    await clickSelector('[data-focus-key="mutant:M002"]', 'second mutant row');
    const mutantFocus = await evaluate('document.activeElement?.dataset?.focusKey || ""');
    if (mutantFocus !== 'mutant:M002') {
      failures.push(`mutant selection did not preserve keyboard focus: ${mutantFocus}`);
    }
    await evaluate('document.querySelector(`[data-focus-key="filter:survived"]`)?.focus()');
    await clickSelector('[data-focus-key="filter:survived"]', 'survived filter');
    const filterFocus = await evaluate('document.activeElement?.dataset?.focusKey || ""');
    const filterPressed = await evaluate('document.querySelector(`[data-focus-key="filter:survived"]`)?.getAttribute("aria-pressed")');
    if (filterFocus !== 'filter:survived' || filterPressed !== 'true') {
      failures.push(`filter change did not preserve keyboard focus: ${JSON.stringify({ filterFocus, filterPressed })}`);
    }
    await clickSelector('[data-focus-key="filter:all"]', 'all results filter');

    browserAcceptanceChecks += 1;
    await evaluate(`(() => {
      const sourceEditor = document.querySelector('#source-editor');
      sourceEditor.value = sourceEditor.value + '\\n';
      sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForExpression('!window.__MUTANTLAB_LAST_REPORT__ && document.querySelectorAll(".results-table tbody tr").length === 0', 3000, 'post-edit stale result invalidation');
    const invalidationCheck = await evaluate(`(() => ({
      reportPresent: Boolean(window.__MUTANTLAB_LAST_REPORT__),
      rows: document.querySelectorAll('.results-table tbody tr').length,
      heatButtons: document.querySelectorAll('button.heat-line').length,
      exportButtons: [...document.querySelectorAll('[data-focus-key^="export-"]')].length,
      detailsEmpty: document.querySelector('#mutant-details')?.textContent.includes('Select a mutant') || false,
      summaryEmpty: document.querySelector('#summary-panel')?.textContent.includes('Run the analysis') || false
    }))()`);
    if (invalidationCheck.reportPresent || invalidationCheck.rows !== 0 || invalidationCheck.heatButtons !== 0 || invalidationCheck.exportButtons !== 0 || !invalidationCheck.detailsEmpty || !invalidationCheck.summaryEmpty) {
      failures.push(`post-edit invalidation verification failed: ${JSON.stringify(invalidationCheck)}`);
    }

    browserAcceptanceChecks += 1;
    await evaluate(`(() => {
      const sourceEditor = document.querySelector('#source-editor');
      const testEditor = document.querySelector('#test-editor');
      sourceEditor.value = ${JSON.stringify(cancellationSource)};
      testEditor.value = ${JSON.stringify(cancellationTests)};
      sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
      testEditor.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForExpression('document.querySelector("#run-button") && !document.querySelector("#run-button").disabled', 5000, 'cancellation run readiness');
    await clickSelector('#run-button', 'cancellation run button');
    await waitForExpression('document.querySelector("#cancel-button") && !document.querySelector("#cancel-button").hidden', 3000, 'cancel control visibility');
    await clickSelector('#cancel-button', 'cancel button');
    await waitForExpression('document.querySelector("#run-status")?.textContent.includes("Run cancelled")', 10000, 'cancellation completion');
    const cancellationCheck = await evaluate(`(() => ({
      reportPresent: Boolean(window.__MUTANTLAB_LAST_REPORT__),
      rows: document.querySelectorAll('.results-table tbody tr').length,
      statusText: document.querySelector('#run-status')?.textContent || '',
      cancelHidden: document.querySelector('#cancel-button')?.hidden
    }))()`);
    if (cancellationCheck.reportPresent || cancellationCheck.rows !== 0 || !cancellationCheck.statusText.includes('Run cancelled') || cancellationCheck.cancelHidden !== true) {
      failures.push(`real cancellation verification failed: ${JSON.stringify(cancellationCheck)}`);
    }

    await evaluate('window.scrollTo(0, 0)');
    await clickSelector('[data-preset-id="auth-rbac-guard"]', 'restore first preset');
    await waitForExpression('document.querySelector("#run-button") && !document.querySelector("#run-button").disabled', 5000, 'restored preset run readiness');
    await clickSelector('#run-button', 'restored preset run button');
    await waitForExpression('document.querySelector("#run-status")?.textContent.includes("Run complete") && window.__MUTANTLAB_LAST_REPORT__', 30000, 'restored preset completion');

    const sandboxProbe = await evaluate(`(async () => {
      const runnerModule = await import('./src/runner.mjs');
      const hostModule = await import('./src/worker-host.mjs');
      const tests = [{ id: 'T001', name: 'returns one', functionName: 'f', args: [], operator: '==', expected: 1 }];
      const job = (jobId, source) => ({ jobId, source, executableSource: source, tests, functionNames: ['f'] });
      const directSource = 'function f() { postMessage({jobId:"direct-forge",status:"completed",passed:true,tests:[]}); return 1; }';
      const escapeSource = 'function f() { const Escape = ({}).constructor.constructor; const world = Escape("return globalThis")(); world.postMessage({jobId:"constructor-forge",status:"completed",passed:true,tests:[]}); return 1; }';
      const direct = await runnerModule.runWorkerJob(hostModule.spawnBrowserWorker, job('direct-forge', directSource), { timeoutMs: 500 });
      const escaped = await runnerModule.runWorkerJob(hostModule.spawnBrowserWorker, job('constructor-forge', escapeSource), { timeoutMs: 500 });
      const control = await runnerModule.runWorkerJob(hostModule.spawnBrowserWorker, job('M001', ${JSON.stringify(controlFailingSource)}), { timeoutMs: 500 });
      const eventForgery = await runnerModule.runWorkerJob(hostModule.spawnBrowserWorker, job('M001', ${JSON.stringify(eventForgeSource)}), { timeoutMs: 500 });
      const eventSurface = await runnerModule.runWorkerJob(hostModule.spawnBrowserWorker, job('event-surface', ${JSON.stringify(eventSurfaceSource)}), { timeoutMs: 500 });
      return {
        directStatus: direct.status,
        directPassed: direct.passed === true,
        escapedStatus: escaped.status,
        escapedPassed: escaped.passed === true,
        controlStatus: control.status,
        controlPassed: control.passed === true,
        eventForgeryStatus: eventForgery.status,
        eventForgeryPassed: eventForgery.passed === true,
        eventSurfaceStatus: eventSurface.status,
        eventSurfacePassed: eventSurface.passed === true
      };
    })()`);
    if (
      sandboxProbe.directStatus !== 'completed' ||
      sandboxProbe.directPassed ||
      sandboxProbe.escapedStatus !== 'completed' ||
      sandboxProbe.escapedPassed ||
      sandboxProbe.controlStatus !== 'completed' ||
      sandboxProbe.controlPassed ||
      sandboxProbe.eventForgeryStatus !== 'completed' ||
      sandboxProbe.eventForgeryPassed ||
      sandboxProbe.eventSurfaceStatus !== 'completed' ||
      !sandboxProbe.eventSurfacePassed
    ) {
      failures.push(`worker sandbox probe failed: ${JSON.stringify(sandboxProbe)}`);
    }
    browserAcceptanceChecks += 1;
    console.log(`worker sandbox probe: ${JSON.stringify(sandboxProbe)}`);

    const hintTarget = await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Generate killing test hint');
      if (!button) return null;
      button.scrollIntoView({ block: 'center' });
      return JSON.parse(JSON.stringify(button.getBoundingClientRect()));
    })()`);
    if (!hintTarget) {
      failures.push('killing-test hint button was not available for the selected survivor');
    } else {
      const hx = Math.round(hintTarget.left + hintTarget.width / 2);
      const hy = Math.round(hintTarget.top + hintTarget.height / 2);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hx, y: hy, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hx, y: hy, button: 'left', clickCount: 1 });
      await waitForExpression('document.querySelector(".hint-box")?.textContent.includes("deterministic static analysis")', 3000, 'killing-test hint analysis');
      await evaluate('window.scrollTo(0, 0)');
    }

    browserAcceptanceChecks += 1;
    const presetIds = await evaluate('[...document.querySelectorAll(".preset-card")].map((button) => button.dataset.presetId)');
    for (const presetId of presetIds.slice(1)) {
      const previousHash = await evaluate('window.__MUTANTLAB_LAST_REPORT__?.reportHash || ""');
      await evaluate('window.scrollTo(0, 0)');
      await clickSelector(`[data-preset-id="${presetId}"]`, `${presetId} preset`);
      await waitForExpression(`document.querySelector('[data-preset-id="${presetId}"]')?.getAttribute('aria-pressed') === 'true'`, 3000, `${presetId} selection`);
      await waitForExpression('document.querySelector("#run-button") && !document.querySelector("#run-button").disabled', 5000, `${presetId} run readiness`);
      await clickSelector('#run-button', `${presetId} run button`);
      await waitForExpression(`window.__MUTANTLAB_LAST_REPORT__ && window.__MUTANTLAB_LAST_REPORT__.reportHash !== ${JSON.stringify(previousHash)} && document.querySelector('#run-status')?.textContent.includes('Run complete')`, 30000, `${presetId} mutation run completion`);
      const check = await evaluate(`(() => {
        const report = window.__MUTANTLAB_LAST_REPORT__;
        return {
          rows: report ? report.rows.length : 0,
          killed: report ? report.outcomes.killed : -1,
          survived: report ? report.outcomes.survived : -1,
          invalid: report ? report.outcomes.invalid : -1,
          timeout: report ? report.outcomes.timeout : -1,
          coverage: report && report.baseline.coverage ? report.baseline.coverage.percent : -1,
          hashLength: report ? report.reportHash.length : 0,
          tableRows: document.querySelectorAll('.results-table tbody tr').length,
          heatButtons: document.querySelectorAll('button.heat-line').length,
          details: document.querySelector('#mutant-details')?.textContent.includes('Exact diff') || false
        };
      })()`);
      browserAcceptanceChecks += 1;
      if (!check.rows || check.rows < 5 || check.killed < 0 || check.survived < 0 || check.killed + check.survived < 1 || check.invalid !== 0 || check.timeout !== 0 || check.coverage !== 100 || check.hashLength !== 64 || check.tableRows !== check.rows || check.heatButtons < 3 || !check.details) {
        failures.push(`preset ${presetId} verification failed: ${JSON.stringify(check)}`);
      }
    }
    await evaluate('window.scrollTo(0, 0)');

    await evaluate(`(() => {
      const sourceEditor = document.querySelector('#source-editor');
      const testEditor = document.querySelector('#test-editor');
      sourceEditor.value = ${JSON.stringify(failingBaselineSource)};
      testEditor.value = ${JSON.stringify(failingBaselineTests)};
      sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
      testEditor.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForExpression('document.querySelector("#run-button") && !document.querySelector("#run-button").disabled', 5000, 'failing baseline run readiness');
    await clickSelector('#run-button', 'failing baseline run button');
    let baselineFailureShown = true;
    try {
      await waitForExpression('document.querySelector("#run-status")?.textContent.includes("Fix the failing baseline tests first")', 5000, 'baseline failure message');
    } catch {
      baselineFailureShown = false;
    }
    const baselineCheck = await evaluate(`(() => ({
      reportPresent: Boolean(window.__MUTANTLAB_LAST_REPORT__),
      rows: document.querySelectorAll('.results-table tbody tr').length,
      statusText: document.querySelector('#run-status')?.textContent || ''
    }))()`);
    if (!baselineFailureShown || baselineCheck.reportPresent || baselineCheck.rows !== 0) {
      failures.push(`failing baseline verification failed: ${JSON.stringify(baselineCheck)}`);
    }
    browserAcceptanceChecks += 1;
    console.log(`failing baseline probe: ${JSON.stringify({ baselineFailureShown, ...baselineCheck })}`);

    for (const width of [1440, 1280, 390]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: width === 390 ? 844 : 1000, deviceScaleFactor: 1, mobile: width === 390 });
      await wait(250);
      const overflow = await evaluate('Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) > window.innerWidth + 1');
      if (overflow) failures.push(`horizontal page overflow at ${width}px`);
      browserAcceptanceChecks += 1;
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: width === 390 });
      writeFileSync(join(shotsDir, `mutantlab-${width}.png`), Buffer.from(shot.data, 'base64'));
    }

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.Worker = function DisabledWorker() { throw new Error("Worker disabled for acceptance probe"); };'
    });
    const workerBlockedLoaded = new Promise((resolvePromise) => cdp.on('Page.loadEventFired', resolvePromise));
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html?worker-blocked` });
    await Promise.race([workerBlockedLoaded, wait(5000)]);
    await waitForExpression('document.readyState === "complete"', 5000, 'worker-blocked page load');
    await waitForExpression('document.querySelector("#run-button")?.disabled === true && document.querySelector("#run-status")?.textContent.includes("Worker probe failed")', 5000, 'worker unavailable state');
    const workerBlockedCheck = await evaluate(`(() => {
      const sourceEditor = document.querySelector('#source-editor');
      sourceEditor.value = 'function f() { return 1; }';
      sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
      return {
        runDisabled: document.querySelector('#run-button')?.disabled === true,
        statusText: document.querySelector('#run-status')?.textContent || '',
        editable: document.querySelector('#source-editor')?.readOnly === false,
        stats: document.querySelector('#source-stats')?.textContent || ''
      };
    })()`);
    if (!workerBlockedCheck.runDisabled || !workerBlockedCheck.statusText.includes('Worker probe failed') || !workerBlockedCheck.editable || !workerBlockedCheck.stats.includes('1 lines')) {
      failures.push(`worker unavailable verification failed: ${JSON.stringify(workerBlockedCheck)}`);
    }

    browserAcceptanceChecks += 3;
    const external = networkUrls.filter((url) => !url.startsWith(`http://127.0.0.1:${port}/`) && !url.startsWith('data:') && url !== 'about:blank');
    if (external.length) failures.push(`external network requests: ${external.join(', ')}`);
    if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.join(' | ')}`);
    if (pageErrors.length) failures.push(`page errors: ${pageErrors.join(' | ')}`);
  } finally {
    if (cdp) cdp.close();
    if (chrome && !chromeExited) {
      chrome.kill('SIGTERM');
      await Promise.race([chromeExit, wait(2000)]);
    }
    if (chrome && !chromeExited) {
      chrome.kill('SIGKILL');
      await Promise.race([chromeExit, wait(1000)]);
    }
    if (server) {
      server.close();
    }
    if (!explicitProfile && profile) {
      let removeError = null;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        try {
          rmSync(profile, { recursive: true, force: true });
          removeError = null;
          break;
        } catch (error) {
          removeError = error;
          await wait(100);
        }
      }
      if (removeError) {
        throw removeError;
      }
    }
  }

  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
  console.log(`browser smoke passed: ${browserAcceptanceChecks} acceptance checks, 0 console errors, 0 page errors, all 4 presets verified, screenshots captured`);
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
