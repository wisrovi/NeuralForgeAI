const fs = require('fs');
const path = require('path');

// Read runtime environment variables
const controlHost = process.env.VITE_CONTROL_HOST || process.env.CONTROL_HOST || '';
const apiHost = process.env.VITE_API_HOST || process.env.CONTROL_HOST || '';
const mlflowTrackingUri = process.env.VITE_MLFLOW_TRACKING_URI || '';
const redisTrackingUrl = process.env.VITE_REDIS_TRACKING_URL || '';
const filebrowserUrl = process.env.VITE_FILEBROWSER_URL || '';
const apiUrl = process.env.VITE_API_URL || '';

// Determine replacement values
const controlHostVal = controlHost
  ? JSON.stringify(controlHost)
  : '(typeof window!=="undefined"?window.location.hostname:"localhost")';
const apiHostVal = apiHost
  ? JSON.stringify(apiHost)
  : '(typeof window!=="undefined"?window.location.hostname:"localhost")';

const extraPairs = [
  `VITE_API_HOST:${apiHostVal}`,
  `VITE_CONTROL_HOST:${controlHostVal}`,
];

if (mlflowTrackingUri) {
  extraPairs.push(`VITE_MLFLOW_TRACKING_URI:${JSON.stringify(mlflowTrackingUri)}`);
}
if (redisTrackingUrl) {
  extraPairs.push(`VITE_REDIS_TRACKING_URL:${JSON.stringify(redisTrackingUrl)}`);
}
if (filebrowserUrl) {
  extraPairs.push(`VITE_FILEBROWSER_URL:${JSON.stringify(filebrowserUrl)}`);
}
if (apiUrl) {
  extraPairs.push(`VITE_API_URL:${JSON.stringify(apiUrl)}`);
}

// Find the index-*.js file
const assetsDir = path.join(__dirname, 'dist', 'assets');
if (fs.existsSync(assetsDir)) {
  const files = fs.readdirSync(assetsDir);
  const jsFile = files.find(f => f.startsWith('index-') && f.endsWith('.js'));
  if (jsFile) {
    const filePath = path.join(assetsDir, jsFile);
    let content = fs.readFileSync(filePath, 'utf8');

    // Match Vite's minified import.meta.env object (both initial and previously patched)
    const match = content.match(
      /([a-zA-Z0-9_$]+)\s*=\s*\{\s*BASE_URL\s*:\s*"\/",\s*DEV\s*:\s*!1,\s*MODE\s*:\s*"production",\s*PROD\s*:\s*!0,\s*SSR\s*:\s*!1(?:,[^{}]*)?\}/
    );
    if (match) {
      const varName = match[1];
      const replacement = `${varName}={BASE_URL:"/",DEV:!1,MODE:"production",PROD:!0,SSR:!1,${extraPairs.join(',')}}`;
      content = content.replace(match[0], replacement);
      fs.writeFileSync(filePath, content, 'utf8');
      console.log(
        `Successfully patched ${jsFile} at runtime with CONTROL_HOST=${controlHost}, VITE_API_HOST=${apiHost}, VITE_MLFLOW_TRACKING_URI=${mlflowTrackingUri}, VITE_REDIS_TRACKING_URL=${redisTrackingUrl}, VITE_FILEBROWSER_URL=${filebrowserUrl}`
      );
    } else {
      console.warn(`Warning: Target env pattern not found in ${jsFile}.`);
    }
  } else {
    console.error('Error: Could not find index-*.js file.');
  }
} else {
  console.error('Error: dist/assets directory not found.');
}
