import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { unzipSync } from 'fflate'

const archive = 'https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip'
const folder = 'twiggy_genie_v1'
const checksums = {
  'restaurants.json': '4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08',
  'dishes.json': 'c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23',
  'intents.json': '9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc',
}
const { values } = parseArgs({ options: { dir: { type: 'string', default: join('dataset', folder) } } })
const directory = values.dir!
const files = Object.entries(checksums).map(([name, hash]) => ({ name, hash, entry: folder + '/' + name }))
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const matches = await Promise.all(files.map(async file => {
  try { return sha256(await readFile(join(directory, file.name))) === file.hash }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}))

if (matches.every(Boolean)) {
  console.log('Official dataset already verified.')
} else {
  const response = await fetch(archive, { signal: AbortSignal.timeout(45000) })
  if (!response.ok) throw new Error(`Official dataset download returned HTTP ${response.status}.`)
  const zipped = new Uint8Array(await response.arrayBuffer())
  if (zipped.length > 2_000_000) throw new Error('Unexpected catalogue archive size.')
  const expected = new Set(files.map(file => file.entry))
  const entries = unzipSync(zipped, { filter: entry => expected.has(entry.name) && entry.originalSize <= 2_000_000 })
  for (const file of files) {
    const contents = entries[file.entry]
    if (!contents || sha256(contents) !== file.hash) throw new Error(`Dataset checksum mismatch for ${file.name}.`)
  }
  await mkdir(directory, { recursive: true })
  await Promise.all(files.map(file => writeFile(join(directory, file.name), entries[file.entry])))
  console.log('Verified and wrote three official dataset files.')
}
