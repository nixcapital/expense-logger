/**
 * Runs every test script, a few at a time, and prints pass / FAIL / not run.
 *
 *   node scripts/run-all-tests.mjs [name-filter] [--jobs=4] [--require-all]
 *
 * "Not run" means a browser or Playwright is missing on this machine. It is never a pass.
 * --require-all (used by CI) makes "not run" count as a failure.
 */
import { spawn } from 'child_process';
import { readdirSync, readFileSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT_MS = 180000;
const MISSING = [
  /Executable doesn't exist at/,
  /Host system is missing dependencies/,
  /Cannot find package 'playwright'/
];

const args = process.argv.slice(2);
const requireAll = args.includes('--require-all');
const jobsArg = args.find((a) => a.startsWith('--jobs='));
const jobs = Math.max(1, Number(jobsArg && jobsArg.slice(7)) || 4);
const filter = args.find((a) => !a.startsWith('--')) || '';

const queue = ['scripts', 'worker/test']
  .flatMap((dir) => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('-test.mjs')).map((f) => dir + '/' + f))
  .filter((f) => f.includes(filter));
if (!queue.length) {
  console.error(`No test script matches "${filter}".`);
  process.exit(1);
}

// Tests run side by side, so two with the same port would break each other.
const ports = {};
for (const file of queue) {
  const port = (/^const PORT = (\d+)/m.exec(readFileSync(join(ROOT, file), 'utf8')) || [])[1];
  if (port && ports[port]) {
    console.error(`${file} and ${ports[port]} both use port ${port}. Give one its own.`);
    process.exit(1);
  }
  if (port) ports[port] = file;
}

function runOne(file) {
  return new Promise((done) => {
    const started = Date.now();
    const env = { ...process.env, EL_ROOT: ROOT };
    const child = spawn(process.execPath, [file], { cwd: ROOT, env });
    let output = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, TIMEOUT_MS);
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) output += `\nStopped after ${TIMEOUT_MS / 1000}s.`;
      const status = code === 0 ? 'pass' : MISSING.some((re) => re.test(output)) ? 'not run' : 'FAIL';
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${status.padEnd(7)} ${seconds.padStart(5)}s  ${file}`);
      done({ file, status, output });
    });
  });
}

const results = [];
async function worker() {
  while (queue.length) results.push(await runOne(queue.shift()));
}
await Promise.all(Array.from({ length: jobs }, worker));

const failed = results.filter((r) => r.status === 'FAIL');
const notRun = results.filter((r) => r.status === 'not run');
const show = requireAll ? failed.concat(notRun) : failed;
for (const r of show) console.log(`\n===== ${r.file}\n${r.output.trim().split('\n').slice(-40).join('\n')}`);

console.log(`\n${results.length - failed.length - notRun.length} passed, ${failed.length} failed, ${notRun.length} not run`);
if (notRun.length && !requireAll) {
  console.log('Not run here (missing browser or Playwright): ' + notRun.map((r) => r.file).join(', '));
}
process.exit(failed.length || (requireAll && notRun.length) ? 1 : 0);
