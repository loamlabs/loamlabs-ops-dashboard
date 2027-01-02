/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false,
  compress: true,
  // the statement importer reads PDFs with pdfjs-dist on the server: keep it out of the bundle
  serverExternalPackages: ['pdfjs-dist'],
  // make sure the deployed function carries the PDF reader files (including its worker)
  outputFileTracingIncludes: { '/api/books': ['./node_modules/pdfjs-dist/legacy/build/**/*'] },
};

module.exports = nextConfig;
