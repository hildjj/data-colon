'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {spawn} = require('node:child_process');
const path = require('node:path');
const {readFile, writeFile, mkdtemp, rm} = require('node:fs/promises');
const os = require('node:os');
const {Buffer} = require('node:buffer');

const pkg = require('../package.json');

async function withTempDir(f) {
  const dir = await mkdtemp(`${path.join(os.tmpdir(), pkg.name)}-`);
  try {
    await f(dir);
  } finally {
    await rm(dir, {force: true, recursive: true});
  }
}

function exec(bin, opts = {}) {
  opts = {
    args: [],
    encoding: 'utf8',
    env: {},
    ...opts,
  };
  return new Promise((resolve, reject) => {
    bin = path.join(__dirname, '..', 'bin', `${bin}.js`);
    const env = {
      ...process.env,
      ...opts.env,
    };
    if (!Array.isArray(opts.args)) {
      throw new Error(`Not array: ${opts.args}`);
    }
    opts.args.unshift(...process.execArgv, bin);
    const c = spawn(process.execPath, opts.args, {
      stdio: 'pipe',
      env,
    });
    c.on('error', reject);
    const bufs = [];
    c.stdout.on('data', b => bufs.push(b));
    c.stderr.on('data', b => bufs.push(b));
    c.on('close', code => {
      const buf = Buffer.concat(bufs);
      const str = buf.toString(opts.encoding);
      if (code === 0) {
        resolve(str);
      } else {
        const err = new Error(`process fail, code ${code}`);
        err.buf = buf;
        err.str = str;
        reject(err);
      }
    });
    c.on('exit', (code, signal) => {
      const problem = code || signal;
      if (problem) {
        reject(new Error(`Invalid exit: ${problem} from ${process.execPath} ${opts.args.join(' ')}`));
      }
    });
    if (opts.stdin != null) {
      c.stdin.write(opts.stdin);
    }
    c.stdin.end();
  });
}

test('help', async () => {
  const txt = await exec('data-colon', {
    args: ['-h'],
  });
  assert.equal(txt, `\
Usage: data-colon [options] [fileOrURI...]

Options:
  -V, --version           output the version number
  -o, --output <file>     Output file name [stdout]
  -m, --mediatype <type>  MIME media type for encoding
  -h, --help              display help for command\n`);
});

test('version', async () => {
  const txt = await exec('data-colon', {
    args: ['-V'],
  });
  assert.equal(txt, `${pkg.version}\n`);
});

test('decode', async () => {
  let txt = await exec('data-colon', {
    args: ['data:text/plain;base64,aGVsbG8gd29ybGQ='],
  });
  assert.equal(txt, 'hello world');
  txt = await exec('data-colon', {
    stdin: 'data:text/plain;base64,aGVsbG8gd29ybGQ=',
  });
  assert.equal(txt, 'hello world');

  await assert.rejects(() => exec('data-colon', {
    args: ['data:text/plain,hello\nworld'],
  }));
});

test('encode', async () => {
  const txt = await exec('data-colon', {
    args: ['-m', 'text/plain'],
    stdin: 'hello world',
  });
  assert.equal(txt, 'data:text/plain;base64,aGVsbG8gd29ybGQ=\n');
});

test('round trip', async () => {
  await withTempDir(async dir => {
    const foo = path.join(dir, 'foo.json');
    const bar = path.join(dir, 'bar.json');
    await writeFile(foo, JSON.stringify({
      foo: 1,
      bar: [true, null],
    }, null, 2));
    let txt = await exec('data-colon', {
      args: [foo],
    });
    assert.equal(
      txt,
      'data:application/json;base64,' +
      'ewogICJmb28iOiAxLAogICJiYXIiOiBbCiAgICB0cnVlLAogICAgbnVsbAogIF0KfQ==\n'
    );
    txt = await exec('data-colon', {
      args: [foo, '-m', 'text/plain'],
    });
    assert.equal(
      txt,
      'data:text/plain;base64,' +
      'ewogICJmb28iOiAxLAogICJiYXIiOiBbCiAgICB0cnVlLAogICAgbnVsbAogIF0KfQ==\n'
    );
    await assert.rejects(() => exec('data-colon', {
      args: [`${foo}-DOES_NOT_EXIST`],
    }));
    await exec('data-colon', {
      args: [foo, '-o', bar],
    });
    assert.equal(
      await readFile(bar, 'utf8'),
      'data:application/json;base64,' +
      'ewogICJmb28iOiAxLAogICJiYXIiOiBbCiAgICB0cnVlLAogICAgbnVsbAogIF0KfQ==\n'
    );
    await exec('data-colon', {
      args: [bar, '-o', foo],
    });
    assert.deepEqual(JSON.parse(await readFile(foo, 'utf8')), {
      foo: 1,
      bar: [true, null],
    });
    await writeFile(foo, '{}');
    assert.equal(await exec('data-colon', {
      args: [foo],
    }), 'data:application/json;base64,e30=\n');
  });
});
