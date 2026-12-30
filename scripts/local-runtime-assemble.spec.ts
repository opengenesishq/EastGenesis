// Standalone test for the local-runtime assembler — a pure, dependency-light
// "one-click ready" configuration builder that sits beside the existing
// desktop runtime model (inspectLocalRuntimes / sandbox/local-execution) and
// never touches the provider native-runtime core.
// Run with: node --import ./scripts/run-spec.mjs scripts/local-runtime-assemble.spec.ts
import { assembleLocalRuntime, parseRequirements, ASSEMBLER_SCHEMA_VERSION } from '../src/main/local-runtime/assemble-runtime'

let passed = 0
let failed = 0

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`)
  }
}

const NOW = 1_700_000_000_000
const PY = { id: 'python', name: 'Python', available: true, executable: '/usr/bin/python3', version: 'Python 3.11.4' }
const NODE = { id: 'node', name: 'Node.js', available: true, executable: '/usr/bin/node', version: 'v20.11.0' }
const NO_RT = []

console.log('== DoD1: Python project -> interpreter + dependency manifest ==')
const pyProject = assembleLocalRuntime(
  { requirementsTxt: 'numpy==1.26.0\npandas>=2.0\nrequests\npytest==8.0.0\n' },
  { detectedRuntimes: [PY], nowMs: NOW }
)
check('schema version', pyProject.schemaVersion, ASSEMBLER_SCHEMA_VERSION)
check('generatedAt uses injected clock', pyProject.generatedAt, NOW)
check('python detected + bound', pyProject.runtimes, [
  { id: 'python', name: 'Python', available: true, executable: '/usr/bin/python3', version: 'Python 3.11.4', binding: 'detected' }
])
check('python dependency list', pyProject.dependencies.python, [
  { name: 'numpy', spec: '==1.26.0' },
  { name: 'pandas', spec: '>=2.0' },
  { name: 'requests', spec: '' },
  { name: 'pytest', spec: '==8.0.0' }
])
check('prepare installs deps', pyProject.commands.prepare, ['python -m pip install -r requirements.txt'])
check('pytest auto-detected test cmd', pyProject.commands.test, 'python -m pytest')
check('can run (interpreter present)', pyProject.capability.canRun, true)
check('no missing', pyProject.capability.missing, [])

console.log('== DoD1: Node project -> deps + scripts -> commands ==')
const nodeProject = assembleLocalRuntime(
  { packageJson: JSON.stringify({
      name: 'demo', version: '1.0.0',
      dependencies: { express: '^4.18.2' },
      devDependencies: { typescript: '^5.4.0' },
      scripts: { test: 'npm run build && node --test', start: 'node src/index.js' }
  }) },
  { detectedRuntimes: [NODE], nowMs: NOW }
)
check('node detected', nodeProject.runtimes[0].id, 'node')
check('node deps (prod then dev)', nodeProject.dependencies.node, [
  { name: 'express', version: '^4.18.2', dev: false },
  { name: 'typescript', version: '^5.4.0', dev: true }
])
check('prepare installs deps', nodeProject.commands.prepare, ['npm install'])
check('test from scripts.test (npm test)', nodeProject.commands.test, 'npm test')
check('start from scripts.start (npm start)', nodeProject.commands.start, 'npm start')

console.log('== DoD2: pure function, input=file strings, output=snapshot config ==')
const snapshot = assembleLocalRuntime(
  { requirementsTxt: 'flask\n', packageJson: JSON.stringify({ name: 'x', dependencies: { a: '1.0.0' } }) },
  { detectedRuntimes: [PY, NODE], nowMs: NOW, platform: 'linux' }
)
check('full mixed-project assembly snapshot', snapshot, {
  schemaVersion: 1,
  generatedAt: NOW,
  platform: 'linux',
  runtimes: [
    { id: 'python', name: 'Python', available: true, executable: '/usr/bin/python3', version: 'Python 3.11.4', binding: 'detected' },
    { id: 'node', name: 'Node.js', available: true, executable: '/usr/bin/node', version: 'v20.11.0', binding: 'detected' }
  ],
  dependencies: {
    python: [{ name: 'flask', spec: '' }],
    node: [{ name: 'a', version: '1.0.0', dev: false }]
  },
  officeToolchain: null,
  commands: { prepare: ['python -m pip install -r requirements.txt', 'npm install'], test: undefined, start: undefined },
  env: {},
  capability: { canRun: true, missing: [], warns: [] }
})

console.log('== DeepSeek-surpass: office toolchain detected from deps ==')
const officeProject = assembleLocalRuntime(
  { requirementsTxt: 'openpyxl==3.1.2\ndocx==1.1.0\n' },
  { detectedRuntimes: [PY], nowMs: NOW }
)
check('openpyxl+docx -> office skills', officeProject.officeToolchain, {
  requires: ['openpyxl', 'docx'],
  skills: ['office-docx', 'office-xlsx']
})
check('office project still runnable', officeProject.capability.canRun, true)

console.log('== DeepSeek-surpass: version-aware engine check (warns, not blocks) ==')
const oldNode = assembleLocalRuntime(
  { packageJson: JSON.stringify({ name: 'y', engines: { node: '>=18.0.0' }, dependencies: { z: '1.0.0' } }) },
  { detectedRuntimes: [{ id: 'node', name: 'Node.js', available: true, executable: '/usr/bin/node', version: 'v16.20.0' }], nowMs: NOW }
)
check('old node warns on engines.node', oldNode.capability.warns, ['Node v16.20.0 does not satisfy engines.node >=18.0.0'])
check('warn does not make it unrunnable', oldNode.capability.canRun, true)

console.log('== routing: pure-python-only vs node-only (no phantom node runtime) ==')
const purePy = assembleLocalRuntime({ requirementsTxt: 'numpy\n' }, { detectedRuntimes: [PY], nowMs: NOW })
check('pure python has only python runtime', purePy.runtimes.map((r) => r.id), ['python'])
check('pure python prepare targets pip', purePy.commands.prepare, ['python -m pip install -r requirements.txt'])

console.log('== boundaries: missing interpreter -> pending + missing + !canRun ==')
const noPy = assembleLocalRuntime({ requirementsTxt: 'numpy\n' }, { detectedRuntimes: NO_RT, nowMs: NOW })
check('python pending when undetected', noPy.runtimes[0].binding, 'pending')
check('python unavailable', noPy.runtimes[0].available, false)
check('missing lists python', noPy.capability.missing, ['python'])
check('cannot run without interpreter', noPy.capability.canRun, false)
check('still suggests prepare command', noPy.commands.prepare, ['python -m pip install -r requirements.txt'])

console.log('== boundaries: empty project -> empty, safe, runnable ==')
const empty = assembleLocalRuntime({}, { detectedRuntimes: [], nowMs: NOW })
check('empty has no runtimes', empty.runtimes, [])
check('empty has no prepare commands', empty.commands.prepare, [])
check('empty is runnable (nothing required)', empty.capability.canRun, true)

console.log('== boundaries: package.json parsing tolerance ==')
const badPkg = assembleLocalRuntime({ packageJson: '{not valid json' }, { detectedRuntimes: [], nowMs: NOW })
check('malformed package.json tolerated (no throw, empty deps + runnable)', [badPkg.dependencies.node.length, badPkg.capability.canRun], [0, true])
check('parseRequirements skips comments/options/dupes', parseRequirements('numpy==1.0\n# c\n-r base.txt\nnumpy>=2.0\n\nrequests'), [
  { name: 'numpy', spec: '==1.0' },
  { name: 'requests', spec: '' }
])

console.log('== env: china mirror wiring ==')
const mirrored = assembleLocalRuntime({ requirementsTxt: 'numpy\n' }, {
  detectedRuntimes: [PY],
  nowMs: NOW,
  env: { chinaMirrorEnabled: true, npmRegistry: 'https://registry.npmmirror.com', pipIndexUrl: 'https://pypi.tuna.tsinghua.edu.cn/simple' }
})
check('mirror env mapping', mirrored.env, { NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com', PIP_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple' })
check('no mirror env when disabled', assembleLocalRuntime({}, { detectedRuntimes: [], nowMs: NOW, env: {} }).env, {})

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)
