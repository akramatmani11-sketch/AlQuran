import { readFile, writeFile } from 'node:fs/promises';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let xml = await readFile(manifestPath, 'utf8');

const permissions = [
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.VIBRATE'
];

const openingTag = xml.match(/<manifest\b[^>]*>/s);
if (!openingTag) throw new Error('Android manifest opening tag was not found');

for (const permissionName of permissions) {
  const permission = '<uses-permission android:name="' + permissionName + '" />';
  if (!xml.includes('android:name="' + permissionName + '"')) {
    xml = xml.replace(/<manifest\b[^>]*>/s, (match) => match + '\n    ' + permission);
  }
}

// Keep app-private reading and preference data out of Android cloud/device backup.
if (/android:allowBackup="[^"]*"/.test(xml)) {
  xml = xml.replace(/android:allowBackup="[^"]*"/, 'android:allowBackup="false"');
} else {
  xml = xml.replace(/<application\b/, '<application\n        android:allowBackup="false"');
}

// Enforce HTTPS-only network traffic even if a generated manifest changes its default.
if (/android:usesCleartextTraffic="[^"]*"/.test(xml)) {
  xml = xml.replace(/android:usesCleartextTraffic="[^"]*"/, 'android:usesCleartextTraffic="false"');
} else {
  xml = xml.replace(/<application\b/, '<application\n        android:usesCleartextTraffic="false"');
}

await writeFile(manifestPath, xml, 'utf8');
console.log('Android permissions and HTTPS-only policy configured in AndroidManifest.xml.');