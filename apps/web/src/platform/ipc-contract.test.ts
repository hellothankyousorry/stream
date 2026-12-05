/**
 * The IPC contract between the web view and the Rust shell.
 *
 * TypeScript cannot see the other side of `invoke`. There is no type to check, no
 * compiler error, no failing build — a wrong argument name is indistinguishable
 * from a correct one until a real window calls it. That is precisely how
 * `db_save` came to be invoked as `{ bytes: number[] }` while Rust declared
 * `data: String` (base64): found by reading both files side by side, not by any
 * tool.
 *
 * So this test reads the Rust source and holds it against what the TypeScript
 * layer sends. It is a source scan rather than an integration test because the
 * failure mode is *drift between two declarations*, and a scan catches drift at
 * the moment it happens instead of the first time a user saves something.
 *
 * What it cannot catch: a wrong value of the right name. That is what
 * `desktop.test.ts` covers, by asserting the encoded payload.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const COMMANDS_RS = read('../../../../apps/desktop/src-tauri/src/commands.rs');
const LIB_RS = read('../../../../apps/desktop/src-tauri/src/lib.rs');
const DESKTOP_TS = read('./desktop.ts');

/**
 * Every command, with the argument names the Rust side declares.
 *
 * `app: AppHandle` is excluded on purpose: Tauri injects it and the caller never
 * sends it.
 */
const CONTRACT: Record<string, string[]> = {
  data_dir: [],
  db_load: [],
  db_save: ['data'],
  keychain_get: ['name'],
  keychain_set: ['name', 'secret'],
  keychain_delete: ['name'],
  save_backup: ['suggested_name', 'data'],
  save_file: ['suggested_name', 'data', 'extension', 'filter_name'],
  attachment_save: ['id', 'data'],
  attachment_read: ['id'],
  attachment_delete: ['id'],
};

/** Splits on commas that are not inside brackets. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if ('([<{'.includes(char)) depth += 1;
    if (')]}>'.includes(char)) depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

/** The parameter names of one `pub fn` / `pub async fn` in commands.rs. */
function parametersOf(source: string, command: string): string[] {
  const header = new RegExp(`pub\\s+(?:async\\s+)?fn\\s+${command}\\s*\\(`).exec(source);
  if (!header) throw new Error(`commands.rs does not declare a command named ${command}`);

  const start = header.index + header[0].length;
  let index = start;
  let depth = 1;
  while (index < source.length && depth > 0) {
    const char = source[index];
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (depth === 0) break;
    index += 1;
  }

  return splitTopLevel(source.slice(start, index))
    .map((part) => /^\s*(?:mut\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(part)?.[1])
    .filter((name): name is string => Boolean(name) && name !== 'app');
}

const camel = (name: string) =>
  name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

describe('ipc contract: commands.rs <-> desktop.ts', () => {
  it('declares every command with the documented argument names', () => {
    for (const [command, expected] of Object.entries(CONTRACT)) {
      expect(parametersOf(COMMANDS_RS, command), command).toEqual(expected);
    }
  });

  it('registers exactly those commands with tauri', () => {
    const handler = /tauri::generate_handler!\[([\s\S]*?)\]/.exec(LIB_RS);
    expect(handler, 'lib.rs must register the commands').not.toBeNull();

    // A command that exists but is not registered fails at runtime with
    // "command not found", which reads like a missing dependency.
    const registered = [...(handler?.[1] ?? '').matchAll(/commands::(\w+)/g)].map(
      (match) => match[1],
    );
    expect(registered.sort()).toEqual(Object.keys(CONTRACT).sort());
  });

  it('calls every command from the web view', () => {
    for (const command of Object.keys(CONTRACT)) {
      expect(DESKTOP_TS, `${command} is never invoked`).toContain(`'${command}'`);
    }
  });

  it('sends each argument under a name tauri will map to the rust parameter', () => {
    for (const [command, parameters] of Object.entries(CONTRACT)) {
      for (const parameter of parameters) {
        // Tauri maps camelCase from JS onto snake_case in Rust, so either
        // spelling is legitimate; anything else is a runtime error. Shorthand
        // object properties (`{ name }`) carry no colon, hence the alternatives.
        const names = [parameter, camel(parameter)];
        const present = names.some((name) =>
          new RegExp(`[\\s{,]${name}\\s*[:},]`).test(DESKTOP_TS),
        );
        expect(present, `${command} never sends ${parameter}`).toBe(true);
      }
    }
  });

  it('does not send the argument names that broke db_save', () => {
    // The exact bug: `bytes` was sent where Rust declares `data`, and a number
    // array where it declares base64 text. Pinned so it cannot come back by
    // copy-paste.
    expect(DESKTOP_TS).not.toMatch(/invoke[^)]*bytes\s*:/);
  });
});
