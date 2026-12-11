import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function runTlc({ modelName, model, config }) {
  const jar = process.env.STRICT_GOAL_TLC_JAR;
  if (!jar || !existsSync(jar)) {
    return { status: 'unavailable', diagnostic: 'Set STRICT_GOAL_TLC_JAR to an installed tla2tools.jar.' };
  }
  if (!model || !config) {
    return { status: 'error', diagnostic: 'The TLA+ model and TLC configuration must both exist.' };
  }

  const scratchRoot = path.resolve(tmpdir());
  const scratchDir = mkdtempSync(path.join(scratchRoot, 'strict-goal-tlc-'));
  const configName = 'check.cfg';
  let result;
  try {
    writeFileSync(path.join(scratchDir, modelName), model);
    writeFileSync(path.join(scratchDir, configName), config);
    result = spawnSync(process.env.STRICT_GOAL_TLC_JAVA || 'java', [
      '-Xmx512m', '-cp', path.resolve(jar), 'tlc2.TLC', '-tool', '-workers', '1', '-config', configName, modelName,
    ], { cwd: scratchDir, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true });
  } finally {
    if (path.dirname(path.resolve(scratchDir)) === scratchRoot) {
      rmSync(scratchDir, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  if (result.error?.code === 'ENOENT') {
    return { status: 'unavailable', diagnostic: 'Java was not found. Set STRICT_GOAL_TLC_JAVA or add Java to PATH.' };
  }
  // TLC_SUCCESS (2193) and the final TLC_STATS (2199), excluding progress and model print output.
  const stdout = (result.stdout ?? '').replaceAll('\r\n', '\n');
  const success = /^@!@!@STARTMSG 2193:0 @!@!@\nModel checking completed\. No error has been found\.$/m.test(stdout);
  const stats = stdout.match(/^@!@!@STARTMSG 2199:0 @!@!@\n[\d,]+ states generated, ([\d,]+) distinct states found, 0 states left on queue\.\n@!@!@ENDMSG 2199 @!@!@$/m);
  const distinctStates = Number(stats?.[1].replaceAll(',', '') ?? 0);
  if (!result.error && result.status === 0 && success && Number.isSafeInteger(distinctStates) && distinctStates > 0) {
    return { status: 'passed', distinct_states: distinctStates };
  }

  const counterexample = result.status >= 10 && result.status <= 14;
  const output = `${stdout}\n${result.stderr ?? ''}`.replace(/^@!@!@(?:START|END)MSG .*\n/gm, '');
  const firstError = output.indexOf('Error:');
  const diagnostic = result.error?.message ?? (firstError < 0 ? output.trim().slice(-2200) : output.slice(firstError, firstError + 2200).trim());
  return { status: counterexample ? 'counterexample' : 'error', tlc_exit_code: result.status, diagnostic };
}
