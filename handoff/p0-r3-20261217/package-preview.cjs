const preview = require('../../electron-builder.windows-preview.cjs')
const root = 'test-results/p0-r3-20261217'
module.exports = {
  ...preview,
  directories: { ...preview.directories, output: root + '/candidate' },
  files: preview.files.map(entry => entry === 'out/**/*'
    ? { from: root + '/out', to: 'out', filter: ['**/*'] }
    : entry)
}
