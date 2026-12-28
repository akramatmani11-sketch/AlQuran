import { mkdir, access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const outputDir = join(process.cwd(), 'public', 'mushaf');
const base = 'https://raw.githubusercontent.com/Miftah-Fentaw/Quran_webp/main/png';
await mkdir(outputDir, { recursive: true });

async function downloadPage(page) {
  const destination = join(outputDir, page + '.png');
  try { await access(destination); return; } catch {}
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(base + '/' + page + '.png');
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length < 1000 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
        throw new Error('Invalid PNG response');
      }
      await writeFile(destination, bytes);
      return;
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, attempt * 700));
    }
  }
  throw new Error('Mushaf page ' + page + ' failed after retries: ' + lastError?.message);
}

const pages = Array.from({ length: 604 }, (_, index) => index + 1);
let completed = 0;
for (let i = 0; i < pages.length; i += 8) {
  await Promise.all(pages.slice(i, i + 8).map(async page => {
    await downloadPage(page);
    completed++;
  }));
  console.log('Mushaf pages: ' + completed + '/604');
}
console.log('Verified all 604 Madinah Mushaf PNG pages for offline packaging.');
