// Require the cloudinary library
import { v2 as cloudinary } from 'cloudinary';
import { ENV_VARS } from '@app/environment/environment.config';
import { HTTP_CLIENT_CONFIG } from '@kernel/application/constants.config';

// Return "https" URLs by setting secure: true
// timeout: 20s to prevent hung requests during Cloudinary outages
//
// DECISION: browser uploads/display use the public frontend cloud identity. These optional
// server credentials configure signed operations only; cleanup is dormant when not configured.
// Both cleanup and the reserved vendor-delete route verify the stored URL belongs to this cloud.
cloudinary.config({
  secure: true,
  cloud_name: ENV_VARS.CLOUDINARY_CLOUD_NAME,
  api_key: ENV_VARS.CLOUDINARY_API_KEY,
  api_secret: ENV_VARS.CLOUDINARY_SECRET,
  timeout: HTTP_CLIENT_CONFIG.CLOUDINARY_TIMEOUT_MS,
});

export { cloudinary };
