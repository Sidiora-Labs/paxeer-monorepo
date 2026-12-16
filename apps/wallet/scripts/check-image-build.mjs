import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const app = path.join(root, 'apps/wallet');
const require = createRequire(path.join(app, 'package.json'));
const ts = require('typescript');

function inside(parent, file) {
  const relative = path.relative(parent, file);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  );
}

function words(value) {
  const result = [];
  let token = '';
  let quote = '';
  let started = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\' && quote !== "'") {
      if (++i === value.length) throw new Error('Unterminated shell escape');
      token += value[i];
      started = true;
    } else if (quote) {
      if (char === quote) quote = '';
      else token += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) result.push(token);
      token = '';
      started = false;
    } else {
      token += char;
      started = true;
    }
  }
  if (quote) throw new Error('Unterminated shell quote');
  if (started) result.push(token);
  return result;
}

function assignment(value, location) {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(value);
  if (!match) throw new Error(`${location}: unsupported assignment ${value}`);
  return [match[1], match[2]];
}

function instructions(source) {
  const result = [];
  let text = '';
  let line = 0;
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    if (!text && (!raw.trim() || raw.trimStart().startsWith('#'))) continue;
    if (!text) line = index + 1;
    const continued = /\\\s*$/.test(raw);
    text += `${raw.replace(/\\\s*$/, '').trim()} `;
    if (continued) continue;
    const match = /^(\w+)\s+(.+)$/.exec(text.trim());
    if (!match) throw new Error(`Dockerfile:${line}: unsupported instruction`);
    result.push({ kind: match[1].toUpperCase(), value: match[2], line });
    text = '';
  }
  if (text) throw new Error(`Dockerfile:${line}: unfinished instruction`);
  return result;
}

function copyInstruction(instruction, workdir) {
  const tokens = words(instruction.value);
  let from;
  while (tokens[0]?.startsWith('--')) {
    const flag = tokens.shift();
    if (flag.startsWith('--from=')) from = flag.slice(7);
    else if (!/^--(?:chown|chmod)=\S+$/.test(flag)) {
      throw new Error(`Dockerfile:${instruction.line}: unsupported COPY option ${flag}`);
    }
  }
  if (tokens.length < 2 || tokens.some((token) => /[*?\[\]$]/.test(token))) {
    throw new Error(`Dockerfile:${instruction.line}: unsupported COPY sources`);
  }
  const destination = path.posix.resolve(workdir, tokens.pop());
  return { ...instruction, sources: tokens, destination, from };
}

function ignoreRules(source) {
  return source.split(/\r?\n/).flatMap((raw, index) => {
    const text = raw.trim();
    if (!text || text.startsWith('#')) return [];
    const allow = text.startsWith('!');
    const pattern = allow ? text.slice(1) : text;
    if (
      !/^(?:\*|[\w.-]+(?:\/[\w.-]+)*|\*\*\/(?:[\w.-]+\*?|\*\.[\w.-]+))$/.test(pattern) ||
      pattern.split('/').some((part) => part === '.' || part === '..')
    ) {
      throw new Error(`Docker ignore:${index + 1}: unsupported pattern ${text}`);
    }
    if (allow && !/^[\w.-]+(?:\/[\w.-]+)*$/.test(pattern)) {
      throw new Error(`Docker ignore:${index + 1}: unsupported inclusion ${text}`);
    }
    const nested = pattern.startsWith('**/');
    const body = (nested ? pattern.slice(3) : pattern)
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replaceAll('*', '[^/]*');
    return [{ allow, expression: new RegExp(`^${nested ? '(?:.*/)?' : ''}${body}(?:/.*)?$`) }];
  });
}

function admitted(file, rules) {
  let result = true;
  for (const rule of rules) if (rule.expression.test(file)) result = rule.allow;
  return result;
}

function readImage() {
  const record = readFileSync(path.join(root, 'deploy/projects/wallet/wallet-pwa.kvx'), 'utf8');
  const imagePath = /^dockerfile\s*=\s*"([^"]+)"\s*$/m.exec(record)?.[1];
  if (!imagePath || !inside(root, path.resolve(root, imagePath)))
    throw new Error('Image record has no local Dockerfile');
  const image = path.join(root, imagePath);
  const stages = [];
  let stage;
  for (const instruction of instructions(readFileSync(image, 'utf8'))) {
    if (instruction.kind === 'FROM') {
      const name = /\sAS\s+(\S+)$/i.exec(instruction.value)?.[1];
      if (!name) throw new Error(`Dockerfile:${instruction.line}: stage needs a name`);
      stage = { name, workdir: '/', operations: [], copies: [] };
      stages.push(stage);
    } else {
      if (!stage) throw new Error(`Dockerfile:${instruction.line}: instruction outside a stage`);
      if (instruction.kind === 'WORKDIR') {
        if (!/^\/?[\w./-]+$/.test(instruction.value))
          throw new Error(`Dockerfile:${instruction.line}: unsupported WORKDIR`);
        stage.workdir = path.posix.resolve(stage.workdir, instruction.value);
      }
      const operation = { ...instruction, workdir: stage.workdir };
      if (instruction.kind === 'COPY') {
        const copy = copyInstruction(instruction, stage.workdir);
        stage.copies.push(copy);
        stage.operations.push(copy);
      } else stage.operations.push(operation);
    }
  }
  if (stages.length !== 3) throw new Error('Expected two build stages and one runtime stage');
  const builds = stages.slice(0, -1);
  for (const current of builds) {
    for (const operation of current.operations) {
      const location = `Dockerfile:${operation.line}`;
      if (operation.kind === 'RUN') {
        operation.prepare = /^corepack enable\s*&&\s*corepack prepare pnpm@[\d.]+ --activate$/.test(
          operation.value
        );
        if (
          !operation.prepare &&
          !operation.value
            .split(/\s*&&\s*/)
            .every((command) => /^(pnpm|npm)\s+[\w./= @:-]+$/.test(command))
        ) {
          throw new Error(`${location}: unsupported RUN ${operation.value}`);
        }
      } else if (operation.kind === 'ENV') {
        operation.assignments = words(operation.value).map((value) => assignment(value, location));
        for (const [, value] of operation.assignments) {
          if (value.includes('$') && !/^\$[A-Za-z_][A-Za-z0-9_]*$/.test(value))
            throw new Error(`${location}: unsupported ENV expansion`);
        }
      } else if (operation.kind === 'ARG') {
        const match = /^([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/.exec(operation.value);
        if (!match) throw new Error(`${location}: unsupported ARG`);
        operation.argument = match[1];
        operation.defaultValue = match[2];
      } else if (operation.kind === 'COPY' && operation.from) {
        const previous = builds
          .slice(0, builds.indexOf(current))
          .find((candidate) => candidate.name === operation.from);
        if (
          !previous ||
          operation.sources.length !== 1 ||
          operation.sources[0] !== operation.destination
        ) {
          throw new Error(`${location}: unsupported stage COPY`);
        }
      } else if (!['COPY', 'WORKDIR'].includes(operation.kind)) {
        throw new Error(`${location}: unsupported build instruction ${operation.kind}`);
      }
    }
  }
  const rules = ignoreRules(readFileSync(`${image}.dockerignore`, 'utf8'));
  const copies = builds.flatMap((current) => current.copies.filter((copy) => !copy.from));
  for (const copy of copies) {
    for (const source of copy.sources) {
      if (!inside(root, path.resolve(root, source)) || !existsSync(path.join(root, source))) {
        throw new Error(`Dockerfile:${copy.line}: invalid copy source ${source}`);
      }
    }
  }
  return { image, builds, runtime: stages.at(-1), copies, rules };
}

function proveProgram(project, model) {
  const config = ts.readConfigFile(project, ts.sys.readFile);
  if (config.error)
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    path.dirname(project),
    undefined,
    project
  );
  if (parsed.errors.length)
    throw new Error(
      ts.formatDiagnosticsWithColorAndContext(parsed.errors, {
        getCurrentDirectory: () => root,
        getCanonicalFileName: (file) => file,
        getNewLine: () => '\n',
      })
    );
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
  const files = program.getSourceFiles().map((source) => path.resolve(source.fileName));
  for (const file of files) {
    if (file.split(path.sep).includes('node_modules')) continue;
    const relative = path.relative(root, file).split(path.sep).join('/');
    const copied = model.copies.some((copy) =>
      copy.sources.some((source) => inside(path.join(root, source), file))
    );
    if (!copied || !admitted(relative, model.rules))
      throw new Error(`Module outside the copy sources: ${relative}`);
  }
  // Exclusions select root files; imported sources still belong to the program.
  return files.length;
}

function run(command, args, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const result = spawnSync(command, args, { stdio: 'inherit', ...options, cwd });
  if (result.error || result.status !== 0) {
    console.error(`Command: ${[command, ...args].join(' ')}\nWorking directory: ${cwd}`);
    if (result.stdout?.length) process.stdout.write(result.stdout);
    if (result.stderr?.length) process.stderr.write(result.stderr);
    throw new Error(
      result.error?.message ??
        `${[command, ...args].join(' ')} exited ${result.status ?? result.signal}`
    );
  }
  return result;
}

function inImage(directory, absolute) {
  const target = path.join(directory, absolute.replace(/^\/+/, ''));
  if (!inside(directory, target))
    throw new Error(`Image path leaves the build directory: ${absolute}`);
  return target;
}

function copySources(directory, model) {
  const options = {
    cwd: root,
    encoding: 'utf8',
    stdio: 'pipe',
    maxBuffer: 32 * 1024 * 1024,
  };
  let temporaryGit;
  let listed;
  try {
    const repository = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], options);
    if (repository.status !== 0 || repository.stdout.trim() !== 'true') {
      temporaryGit = mkdtempSync(path.join(tmpdir(), 'wallet-image-index-'));
      options.env = {
        ...process.env,
        GIT_DIR: temporaryGit,
        GIT_WORK_TREE: root,
        GIT_INDEX_FILE: path.join(temporaryGit, 'index'),
      };
      run('git', ['init', '--quiet'], options);
      run('git', ['add', '-A'], options);
    }
    listed = run(
      'git',
      [
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        ...new Set(model.copies.flatMap((copy) => copy.sources)),
      ],
      options
    );
  } finally {
    if (temporaryGit) rmSync(temporaryGit, { recursive: true, force: true });
  }
  const files = [...new Set(listed.stdout.split('\0').filter(Boolean))];
  let count = 0;
  for (const copy of model.copies) {
    for (const source of copy.sources) {
      const original = path.join(root, source);
      const isDirectory = lstatSync(original).isDirectory();
      for (const file of files) {
        if (!inside(original, path.join(root, file)) || !admitted(file, model.rules)) continue;
        const relative = isDirectory
          ? path.relative(original, path.join(root, file))
          : path.basename(file);
        const destination = path.join(inImage(directory, copy.destination), relative);
        mkdirSync(path.dirname(destination), { recursive: true });
        const originalFile = path.join(root, file);
        if (lstatSync(originalFile).isSymbolicLink()) {
          const link = readlinkSync(originalFile);
          if (
            path.isAbsolute(link) ||
            !inside(directory, path.resolve(path.dirname(destination), link))
          )
            throw new Error(`Copy source link leaves the build directory: ${file}`);
          if (existsSync(destination)) rmSync(destination);
          symlinkSync(link, destination);
        } else copyFileSync(originalFile, destination);
        count++;
      }
    }
  }
  return count;
}

function buildEnvironment() {
  const environment = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (
      [
        'PATH',
        'HOME',
        'TMPDIR',
        'TMP',
        'TEMP',
        'PNPM_HOME',
        'COREPACK_HOME',
        'XDG_CACHE_HOME',
        'XDG_CONFIG_HOME',
        'XDG_DATA_HOME',
      ].includes(name) ||
      /^npm_config_/i.test(name)
    )
      environment[name] = value;
  }
  return environment;
}

function build(directory, model) {
  const surface = JSON.parse(
    readFileSync(path.join(root, 'tools/ui-check/surfaces/wallet.json'), 'utf8')
  );
  const standIns = {};
  for (const word of words(surface.build)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) break;
    const [name, value] = assignment(word, 'Surface build');
    standIns[name] = value;
  }
  const base = buildEnvironment();
  const versions = ['pnpm', 'npm'].map((manager) => {
    const result = run(manager, ['--version'], {
      cwd: inImage(directory, model.builds.at(-1).workdir),
      env: base,
      encoding: 'utf8',
      stdio: 'pipe',
    });
    const version = result.stdout.trim();
    if (manager === 'pnpm') {
      const manifest = JSON.parse(readFileSync(path.join(app, 'package.json'), 'utf8'));
      const expectedMajor = /^pnpm@(\d+)\./.exec(manifest.packageManager)?.[1];
      const actualMajor = /^(\d+)\./.exec(version)?.[1];
      if (!expectedMajor || actualMajor !== expectedMajor)
        throw new Error(
          `Available pnpm ${version} differs from wallet packageManager ${manifest.packageManager}`
        );
    }
    return `${manager} ${version}`;
  });
  console.log(`Step 4: run image build commands (${versions.join(', ')})`);
  for (const stage of model.builds) {
    const environment = { ...base };
    const argumentsInStage = new Set();
    for (const operation of stage.operations) {
      if (operation.kind === 'ARG') {
        const name = operation.argument;
        argumentsInStage.add(name);
        const value = process.env[name] ?? standIns[name] ?? operation.defaultValue;
        if (value !== undefined) environment[name] = value;
      } else if (operation.kind === 'ENV') {
        const values = operation.assignments.map(([name, value]) => {
          if (!value.startsWith('$')) return [name, value];
          const reference = value.slice(1);
          if (!argumentsInStage.has(reference) && !(reference in environment))
            throw new Error(`Dockerfile:${operation.line}: undeclared ENV reference ${reference}`);
          return [name, environment[reference] ?? ''];
        });
        Object.assign(environment, Object.fromEntries(values));
      } else if (operation.kind === 'RUN' && !operation.prepare) {
        const cwd = inImage(directory, operation.workdir);
        mkdirSync(cwd, { recursive: true });
        try {
          for (const command of operation.value.split(/\s*&&\s*/)) {
            const [executable, ...args] = words(command);
            const mapped = args.map((arg) =>
              arg === '/src' || arg.startsWith('/src/') ? inImage(directory, arg) : arg
            );
            run(executable, mapped, { cwd, env: environment });
          }
        } catch (error) {
          throw new Error(`Dockerfile:${operation.line}: ${operation.value}: ${error.message}`);
        }
      }
    }
  }
}

function proveOutput(directory, model, configurations) {
  const lastBuild = model.builds.at(-1);
  const outputs = model.runtime.copies.filter((copy) => copy.from === lastBuild.name);
  if (outputs.length !== 3) throw new Error('Expected three runtime copies from the build stage');
  for (const output of outputs) {
    for (const source of output.sources)
      if (!existsSync(inImage(directory, source)))
        throw new Error(`Runtime copy source is missing: ${source}`);
  }
  const command = model.runtime.operations.find((operation) => operation.kind === 'CMD');
  const commandPath = JSON.parse(command.value)[0];
  const startupCopy = model.runtime.copies.find((copy) => copy.destination === commandPath);
  if (!startupCopy || startupCopy.sources.length !== 1)
    throw new Error('Runtime command has no single startup script');
  const startup = readFileSync(path.join(root, startupCopy.sources[0]), 'utf8');
  const entry = /\bnode\s+(\/[^\s"']+\.js)(?:\s|$)/m.exec(startup)?.[1];
  if (!entry) throw new Error('Startup script has no Node entry file');
  const output = outputs.find((copy) => inside(copy.destination, entry));
  if (
    !output ||
    !existsSync(
      path.join(inImage(directory, output.sources[0]), path.relative(output.destination, entry))
    )
  )
    throw new Error(`Standalone entry is missing: ${entry}`);
  for (const config of configurations) {
    const copied = inImage(directory, path.posix.join(lastBuild.workdir, config.name));
    if (
      !readFileSync(copied).equals(config.bytes) ||
      !readFileSync(path.join(app, config.name)).equals(config.bytes)
    )
      throw new Error(`Build changed ${config.name}`);
  }
}

function main() {
  let directory;
  let keep = false;
  let step = 1;
  try {
    let programOnly = false;
    let project = path.join(app, 'tsconfig.build.json');
    for (let i = 2; i < process.argv.length; i++) {
      const option = process.argv[i];
      if (option === '--program') programOnly = true;
      else if (option === '--keep') keep = true;
      else if (option === '--project' && process.argv[i + 1])
        project = path.resolve(root, process.argv[++i]);
      else throw new Error(`Unknown option ${option}`);
    }
    const model = readImage();
    console.log(
      `Step 1: read ${path.relative(root, model.image)}, its ignore rules and two build stages`
    );
    step = 2;
    const sources = proveProgram(project, model);
    console.log(
      `Step 2: ${path.relative(root, project)} reads ${sources} sources within the copy and exclusion rules`
    );
    if (programOnly) return;
    step = 3;
    directory = mkdtempSync(path.join(tmpdir(), 'wallet-image-build-'));
    if (inside(root, directory)) throw new Error('Build directory must be outside the checkout');
    const count = copySources(directory, model);
    const configurations = ['tsconfig.build.json', 'tsconfig.json'].map((name) => ({
      name,
      bytes: readFileSync(path.join(app, name)),
    }));
    console.log(`Step 3: copy ${count} versioned and unignored files into the image layout`);
    step = 4;
    build(directory, model);
    step = 5;
    proveOutput(directory, model, configurations);
    console.log(
      'Step 5: runtime output and entry file exist; TypeScript configurations are unchanged'
    );
  } catch (error) {
    console.error(`Step ${step} failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (directory) {
      if (keep) console.log(`Build directory: ${directory}`);
      else rmSync(directory, { recursive: true, force: true });
    }
  }
}

main();
