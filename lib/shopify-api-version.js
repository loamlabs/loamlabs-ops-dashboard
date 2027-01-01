// The ONE Shopify Admin API version the dashboard uses. Change it here, nowhere else (a test fails if a file spells a version out).
// 2026-10 = latest stable on Dec 31 2026 (https://shopify.dev/docs/api/usage/versioning): supported until October 16, 2027.
// Each quarter: move this to the newest stable, run the tests, open every tab (see the batch 2 report for the click list).
const SHOPIFY_API_VERSION = '2026-10';
module.exports = { SHOPIFY_API_VERSION };
