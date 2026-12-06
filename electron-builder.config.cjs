const fs = require('node:fs')
const path = require('node:path')

const iconPath = path.join(__dirname, 'build', 'icon.icns')

module.exports = {
  appId: 'com.zcode.app',
  productName: 'Z code',
  copyright: 'Z code',
  directories: {
    output: 'release',
    buildResources: 'build',
  },
  files: ['dist/**/*', 'dist-electron/**/*', 'electron/*.cjs', 'brand/**/*', 'package.json'],
  asar: true,
  npmRebuild: false,
  electronDist: path.join(__dirname, 'node_modules', 'electron', 'dist'),
  artifactName: 'Z.code-${version}-${arch}.${ext}',
  mac: {
    category: 'public.app-category.developer-tools',
    target: [
      {
        target: 'dmg',
        arch: ['arm64'],
      },
    ],
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    identity: '-',
    notarize: false,
    hardenedRuntime: false,
    gatekeeperAssess: false,
    darkModeSupport: true,
  },
  dmg: {
    title: 'Z code ${version}',
    contents: [
      { x: 150, y: 240, type: 'file' },
      { x: 430, y: 240, type: 'link', path: '/Applications' },
    ],
  },
}