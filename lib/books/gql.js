// lib/books/gql.js
// Wraps a read-only Admin GraphQL function so a busy store (Shopify "Throttled" or HTTP 429) is waited out instead of failing the sync.
function withRetry(gql, { tries = 6, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    return async function retrying(query, variables) {
        let last;
        for (let i = 0; i < tries; i++) {
            try { return await gql(query, variables); } catch (e) {
                last = e;
                if (!/throttled|HTTP 429|HTTP 5\d\d/i.test(String(e.message))) throw e;
                await sleep(1500 * (i + 1));
            }
        }
        throw last;
    };
}
module.exports = { withRetry };
