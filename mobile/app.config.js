// Extends app.json. When the patient app is published as a website in a
// sub-folder (e.g. GitHub Pages /MEDFINDER/app), EXPO_BASE_URL sets that path.
// GOOGLE_MAPS_ANDROID_KEY (optional) turns on the built-in map in the Android app;
// without it the app shows an "Open in Google Maps" panel instead.
// google-services.json (optional, written by CI from the GOOGLE_SERVICES_JSON secret) turns on
// phone notifications through Firebase; without it the app builds the same, without them.
const fs = require('fs');
const path = require('path');

const mapsKey = process.env.GOOGLE_MAPS_ANDROID_KEY;
// APP_BUILD (set by CI to the run number) numbers each build: version 1.0.N, Android versionCode N.
// Local builds are 0 and never show the update prompt.
const build = Number(process.env.APP_BUILD) || 0;
const firebase = fs.existsSync(path.join(__dirname, 'google-services.json'));

module.exports = ({ config }) => ({
  ...config,
  ...(build ? { version: `1.0.${build}` } : {}),
  android: {
    ...config.android,
    ...(build ? { versionCode: build } : {}),
    ...(mapsKey ? { config: { ...(config.android?.config || {}), googleMaps: { apiKey: mapsKey } } } : {}),
    ...(firebase ? { googleServicesFile: './google-services.json' } : {}),
  },
  extra: { ...config.extra, androidMaps: !!mapsKey, build },
  web: {
    ...config.web,
    name: 'MedFinder',
    shortName: 'MedFinder',
    themeColor: '#0b4a2e',
    backgroundColor: '#ffffff',
  },
  experiments: {
    ...config.experiments,
    ...(process.env.EXPO_BASE_URL ? { baseUrl: process.env.EXPO_BASE_URL } : {}),
  },
});
