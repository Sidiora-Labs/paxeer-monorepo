export function missingObjectStoreSettings(): string[] {
  const settings = {
    S3_ENDPOINT_URL: process.env.S3_ENDPOINT_URL,
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
    S3_BUCKET: process.env.S3_BUCKET,
  };
  return Object.entries(settings)
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name);
}
