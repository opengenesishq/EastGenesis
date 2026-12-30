// Override: disable electron rebuild so electron-builder uses the existing
// prebuilt native binaries (node-pty win32-x64 prebuild) instead of compiling
// from source (which requires Visual Studio). Deep-merged into package.json "build".
module.exports = {
  electronRebuild: {
    enabled: false
  }
}
