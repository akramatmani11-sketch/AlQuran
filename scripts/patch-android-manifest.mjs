import { readFile, writeFile } from 'node:fs/promises';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let xml = await readFile(manifestPath, 'utf8');
const permission = '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />';
if (!xml.includes('android.permission.SCHEDULE_EXACT_ALARM')) {
  xml = xml.replace('<manifest', '<manifest');
  const firstTagEnd = xml.indexOf('>');
  if (firstTagEnd < 0) throw new Error('Invalid Android manifest');
  xml = xml.slice(0, firstTagEnd + 1) + '\n    ' + permission + xml.slice(firstTagEnd + 1);
  await writeFile(manifestPath, xml);
}
console.log('Android exact-alarm permission is configured.');