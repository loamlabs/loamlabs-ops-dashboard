/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  compress: true,
  // the statement importer reads PDFs with pdfjs-dist on the server: keep it out of the bundle
  serverExternalPackages: ['pdfjs-dist'],
};

module.exports = nextConfig;
