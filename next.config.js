/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    esmExternals: 'loose',
  },
  webpack: (config) => {
    // Ensure .mjs in node_modules stays ESM so import.meta is valid
    config.module.rules.push({
      test: /\.mjs$/,
      include: /node_modules/,
      type: 'javascript/esm',
    });
    return config;
  },
};

module.exports = nextConfig;
