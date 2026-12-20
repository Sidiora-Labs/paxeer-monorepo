const nextConfig = {
  distDir: "dist",
  // BIP32's base encoding dependency can expose TypeScript in a private SDK install.
  transpilePackages: ["@scure/bip32", "@scure/base"],
  serverExternalPackages: [
    "@sidioralabs/layerx-next",
    "@sidioralabs/layerx-seller-middleware",
    "@sidioralabs/layerx-buyer-middleware",
    "@sidioralabs/layerx-sdk",
  ],
};

export default nextConfig;
