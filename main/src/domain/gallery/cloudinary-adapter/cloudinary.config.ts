export const CLOUDINARY_UPLOAD_URL = (cloudName: string) =>
  `https://api.cloudinary.com/v1_1/${cloudName}/image/upload` as const;

// DECISION: unsigned preset kept for now while traffic is zero (owner); signed upload is planned in docs/PLANS_TODO/PLAN_CLOUDINARY_SIGNED_UPLOAD.md.
export const cloudinaryUploadPreset = 'ml_default' as const;

export const CLOUDINARY_UPLOAD_FLAGS = 'strip_profile' as const;
