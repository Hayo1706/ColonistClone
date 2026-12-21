import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

const packagePath = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/

function readPackage(dir: string) {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    name: string
    version: string
    license?: string
    dependencies?: Record<string, string>
  }
}

// Finds a dependency the way Node does, from the nearest node_modules folder upward.
function findPackageDir(fromDir: string, name: string) {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    if (dirname(dir) === dir) return undefined
  }
}

// Emits third-party-licenses.txt beside the built app. It covers every package with code in a chunk, plus
// their runtime dependencies, because some packages (such as the Discord SDK) ship their dependencies inlined.
export const thirdPartyLicenses: Plugin = {
  name: 'third-party-licenses',
  apply: 'build',
  generateBundle(_options, bundle) {
    const packageDirs = new Set<string>()
    const addPackage = (dir: string) => {
      if (packageDirs.has(dir)) return
      packageDirs.add(dir)
      for (const dependency of Object.keys(readPackage(dir).dependencies ?? {})) {
        if (dependency.startsWith('@types/')) continue
        const dependencyDir = findPackageDir(dir, dependency)
        if (dependencyDir) addPackage(dependencyDir)
      }
    }
    for (const output of Object.values(bundle)) {
      if (output.type !== 'chunk') continue
      for (const id of Object.keys(output.modules)) {
        const match = packagePath.exec(id.replace(/^\0/, ''))
        if (match) addPackage(match[1])
      }
    }

    const notices = new Map<string, string>()
    for (const dir of packageDirs) {
      const { name, version, license } = readPackage(dir)
      const licenseFile = readdirSync(dir).find((file) => /^(licen[cs]e|copying)(\.|$)/i.test(file))
      notices.set(`${name}@${version}`, licenseFile
        ? readFileSync(join(dir, licenseFile), 'utf8').trim()
        : `Licensed under ${license ?? 'an unspecified license'}.`)
    }

    this.emitFile({
      type: 'asset',
      fileName: 'third-party-licenses.txt',
      source: [
        'Third-party software bundled with this game.',
        ...[...notices].sort(([a], [b]) => a.localeCompare(b))
          .map(([title, text]) => `${'='.repeat(72)}\n${title}\n${'='.repeat(72)}\n\n${text}`),
      ].join('\n\n') + '\n',
    })
  },
}
