// Adds Firebase's Android settings file to the build only when it's there (CI writes it from the
// GOOGLE_SERVICES_JSON secret). Without it the app builds the same, just without phone notifications.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const file = path.join(__dirname, 'google-services.json');
  return fs.existsSync(file)
    ? { ...config, android: { ...config.android, googleServicesFile: './google-services.json' } }
    : config;
};
