import client from './client';

// What this build is told about updates, from the build number the client
// sends with every request (see UpdateWall):
// { platform, build, minBuild, latestBuild, latestVersion, downloadUrl, notes,
//   updateRequired, updateAvailable }
// No auth, and answered even to a build that is too old for everything else.
// A server from before force update answers 404.
export const fetchAppRelease = async () => {
  const { data } = await client.get('/app/release');
  knownFeatures = data.data.release?.features ?? {};
  return data.data.release;
};

// What this server can do beyond the basics, from the same answer:
// { features: { reminderPeople: true } } once the server has it. A feature
// the app needs the server for stays off until the server says it is there,
// so a newer build never offers what an older server would refuse.
let knownFeatures = null;
export const serverHasFeature = (name) => Boolean(knownFeatures?.[name]);
export const checkServerFeature = async (name) => {
  try {
    await fetchAppRelease();
  } catch {
    // Offline: go by what it said last time.
  }
  return serverHasFeature(name);
};

// The app's name and logo as set in the admin panel, and where invite links
// point: { appName, logoUrl, inviteBaseUrl, updatedAt }. No auth. A server
// from before branding existed answers 404, and the app stays Splix.
export const fetchBranding = async () => {
  const { data } = await client.get('/app/branding');
  return data.data.branding;
};
