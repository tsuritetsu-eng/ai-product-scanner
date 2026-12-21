/**
 * Price provider boundary.
 * The first prototype deliberately does not invent market prices.
 * Replace this function with a server endpoint backed by permitted
 * marketplace/product APIs. Never put secret API keys in browser code.
 */
export async function lookupPrice(detection) {
  return {
    status: "unavailable",
    label: "価格データ未接続",
    detail: "商品特定・価格APIは次段階で接続",
    source: null,
    checkedAt: new Date().toISOString()
  };
}
