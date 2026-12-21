const clean = value => String(value ?? "").trim();
const cache = new Map();

function normalize(code) {
  return clean(code).replace(/[\s-]/g, "");
}

function fromUpcItemDb(item) {
  const name = clean(item?.title || item?.description || item?.name);
  if (!name) return null;
  return {
    name,
    brand: clean(item?.brand || item?.manufacturer),
    detail: clean(item?.category),
    image: item?.images?.[0] || "",
    source: "UPCitemdb"
  };
}

function fromOpenFacts(data, source) {
  const p = data?.product;
  if (data?.status !== 1 || !p) return null;
  const name = clean(p.product_name_ja || p.product_name || p.product_name_en);
  if (!name) return null;
  return {
    name,
    brand: clean(p.brands),
    detail: clean(p.quantity),
    image: clean(p.image_front_url || p.image_url),
    source
  };
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Accept: "application/json", ...(options.headers || {}) }
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Multi-catalogue GTIN/JAN lookup.
 * Never fabricates a product title: only returns a title supplied by a catalogue.
 */
export async function lookupBarcode(rawCode) {
  const code = normalize(rawCode);
  if (!/^\d{8,14}$/.test(code)) return null;
  if (cache.has(code)) return cache.get(code);

  const lookups = [
    async () => {
      const data = await fetchJson(`https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(code)}`);
      const item = data?.items?.[0];
      return fromUpcItemDb(item);
    },
    async () => fromOpenFacts(
      await fetchJson(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_ja,product_name_en,brands,quantity,image_front_url,image_url`),
      "Open Food Facts"
    ),
    async () => fromOpenFacts(
      await fetchJson(`https://world.openbeautyfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_ja,product_name_en,brands,quantity,image_front_url,image_url`),
      "Open Beauty Facts"
    ),
    async () => fromOpenFacts(
      await fetchJson(`https://world.openproductsfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_ja,product_name_en,brands,quantity,image_front_url,image_url`),
      "Open Products Facts"
    ),
    async () => fromOpenFacts(
      await fetchJson(`https://world.openpetfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_ja,product_name_en,brands,quantity,image_front_url,image_url`),
      "Open Pet Food Facts"
    )
  ];

  // Ask independent catalogues concurrently; first usable, named result wins.
  const results = await Promise.allSettled(lookups.map(fn => fn()));
  for (const result of results) {
    if (result.status === "fulfilled" && result.value?.name) {
      cache.set(code, result.value);
      return result.value;
    }
  }

  // ISBNs may also be present in Google Books even when a barcode catalogue misses them.
  if (code.length === 13 && (code.startsWith("978") || code.startsWith("979"))) {
    try {
      const data = await fetchJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(code)}`);
      const info = data?.items?.[0]?.volumeInfo;
      if (info?.title) {
        const found = {
          name: clean(info.title),
          brand: clean(info.publisher),
          detail: (info.authors || []).join(", "),
          source: "Google Books"
        };
        cache.set(code, found);
        return found;
      }
    } catch {}
  }

  cache.set(code, null);
  return null;
}
