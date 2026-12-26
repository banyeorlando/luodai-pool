import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function releaseFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.endsWith('.map')) continue;
    const name = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await releaseFiles(join(directory, entry.name), name + '/'));
    if (entry.isFile() && name !== 'sw.js') files.push(name);
  }
  return files;
}

export async function buildOfflineWorker(folder) {
  const filenames = (await releaseFiles(folder)).sort();
  for (const required of ['index.html', 'manifest.webmanifest']) {
    if (!filenames.includes(required)) throw new Error(`Offline build is missing ${required}`);
  }
  const files = await Promise.all(filenames.map(async name => {
    const bytes = await readFile(join(folder, name));
    const integrity = 'sha256-' + createHash('sha256').update(bytes).digest('base64');
    return [name, integrity];
  }));
  const worker = await readFile(new URL('./offline-worker.js', import.meta.url), 'utf8');
  const manifest = JSON.stringify(files);
  const version = createHash('sha256').update(manifest).update(worker).digest('hex').slice(0, 20);
  await writeFile(join(folder, 'sw.js'), `const RELEASE = ${JSON.stringify(version)};\nconst FILES = ${manifest};\n\n${worker}`);
  return { version, count: files.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const folder = process.argv[2] ?? fileURLToPath(new URL('../dist/', import.meta.url));
  const { version, count } = await buildOfflineWorker(folder);
  process.stdout.write(`Offline release ${version} · ${count} files\n`);
}
