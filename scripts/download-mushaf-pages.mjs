import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const out = join(process.cwd(), 'public', 'mushaf');
await mkdir(out, { recursive: true });
const base = 'https://raw.githubusercontent.com/Miftah-Fentaw/Quran_webp/main/png';
const workers = 10;
let next = 1, failed = [];
async function worker() {
  while (true) {
    const page = next++;
    if (page > 604) return;
    const url = base + '/' + page + '.png';
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length < 1000) throw new Error('image too small');
      await writeFile(join(out, String(page).padStart(3,'0') + '.jpg'), bytes);
      // Source images may be PNG despite extension; browser detects their actual content.
    } catch (error) {
      failed.push(page + ': ' + error.message);
    }
  }
}
await Promise.all(Array.from({ length: workers }, worker));
if (failed.length) {
  console.error('Failed to download ' + failed.length + ' Mushaf pages:', failed.join(', '));
  process.exit(1);
}
console.log('Downloaded all 604 Mushaf pages for offline inclusion.');
