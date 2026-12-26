// Extends app.json. When the patient app is published as a website in a
// sub-folder (e.g. GitHub Pages /MEDFINDER/app), EXPO_BASE_URL sets that path.
// GOOGLE_MAPS_ANDROID_KEY (optional) turns on the built-in map in the Android app;
// without it the app shows an "Open in Google Maps" panel instead.
// google-services.json (optional, written by CI from the GOOGLE_SERVICES_JSON secret) turns on
// phone notifications through Firebase; without it the app builds the same, without them.
const fs = require('fs');
const path = require('path');

const mapsKey = process.env.GOOGLE_MAPS_ANDROID_KEY;
const firebase = fs.existsSync(path.join(__dirname, 'google-services.json'));

module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    ...(mapsKey ? { config: { ...(config.android?.config || {}), googleMaps: { apiKey: mapsKey } } } : {}),
    ...(firebase ? { googleServicesFile: './google-services.json' } : {}),
  },
  extra: { ...config.extra, androidMaps: !!mapsKey },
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
