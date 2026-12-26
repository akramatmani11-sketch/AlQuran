import { readFile, writeFile } from 'node:fs/promises';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let xml = await readFile(manifestPath, 'utf8');
const permission = '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />';

if (!xml.includes('android.permission.SCHEDULE_EXACT_ALARM')) {
  const openingTag = xml.match(/<manifest\\b[^>]*>/s);
  if (!openingTag) throw new Error('Android manifest opening tag was not found');
  // Android permissions must be direct children of <manifest>, not before the root element.
  xml = xml.replace(openingTag[0], openingTag[0] + '\\n    ' + permission);
  await writeFile(manifestPath, xml, 'utf8');
}

console.log('Android exact-alarm permission is configured inside <manifest>.');