// Network smoke test for the city lookup used by manual location settings.
// This confirms the currently documented AlAdhan endpoint and coordinate metadata.
const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Algiers',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric'
}).format(new Date()).split('/');
const date = parts.join('-');
const url = `https://api.aladhan.com/v1/timingsByCity/${date}?city=Algiers&country=Algeria&method=19`;

const response = await fetch(url, {
  headers: { Accept: 'application/json' },
  signal: AbortSignal.timeout(15000)
});
if (!response.ok) throw new Error(`AlAdhan city lookup returned HTTP ${response.status}`);
const result = await response.json();
const latitude = Number(result?.data?.meta?.latitude);
const longitude = Number(result?.data?.meta?.longitude);
if (result?.code !== 200 || !Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
  throw new Error('AlAdhan city lookup did not return valid coordinates in data.meta');
}
console.log(`AlAdhan city lookup OK: Algiers, Algeria (${latitude}, ${longitude})`);
