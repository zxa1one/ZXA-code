const fs = require('node:fs')
const path = require('node:path')

const iconPath = path.join(__dirname, 'build', 'icon.icns')
const icoPath = path.join(__dirname, 'build', 'icon.ico')
const hostDist = path.join(__dirname, 'node_modules', 'electron', 'dist')
// Cross-target builds must let electron-builder fetch the matching Electron binary;
// only reuse the local copy when the requested target runs on this host.
const winRequested = process.argv.includes('--win')
const macRequested = process.argv.includes('--mac')
const hostMatchesTarget = winRequested
  ? process.platform === 'win32'
  : macRequested
    ? process.platform === 'darwin'
    : true

module.exports = {
  appId: 'com.zxacode.app',
  productName: 'ZXA code',
  copyright: 'ZXA code',
  directories: {
    output: 'release',
    buildResources: 'build',
  },
  files: ['dist/**/*', 'dist-electron/**/*', 'electron/*.cjs', 'brand/**/*', 'package.json'],
  asar: true,
  npmRebuild: false,
  forceCodeSigning: process.env.ZXA_REQUIRE_SIGNING === 'true',
  electronDist: hostMatchesTarget && fs.existsSync(hostDist) ? hostDist : undefined,
  artifactName: 'ZXA.code-${version}-${arch}.${ext}',
  mac: {
    category: 'public.app-category.developer-tools',
    target: [
      {
        target: 'dmg',
        arch: ['arm64'],
      },
    ],
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    identity: process.env.CSC_LINK ? undefined : '-',
    notarize: Boolean(process.env.CSC_LINK),
    hardenedRuntime: Boolean(process.env.CSC_LINK),
    gatekeeperAssess: false,
    darkModeSupport: true,
  },
  dmg: {
    title: 'ZXA code ${version}',
    contents: [
      { x: 150, y: 240, type: 'file' },
      { x: 430, y: 240, type: 'link', path: '/Applications' },
    ],
  },
  win: {
    target: [
      {
        target: 'nsis',
      },
    ],
    extraResources: fs.existsSync(path.join(__dirname, 'native', 'windows-sandbox', 'bin'))
      ? [
          {
            from: 'native/windows-sandbox/bin/${arch}',
            to: 'windows-sandbox/${arch}',
            filter: ['zxa-win-sandbox.exe', 'zxa-win-sandbox.sha256'],
          },
        ]
      : [],
    icon: fs.existsSync(icoPath) ? icoPath : undefined,
    // Embedding the exe icon and version metadata uses rcedit, which needs a Windows host.
    signAndEditExecutable: process.platform === 'win32',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'ZXA code',
    artifactName: 'ZXA.code-${version}-${arch}-setup.${ext}',
    uninstallDisplayName: 'ZXA code',
  },
}
