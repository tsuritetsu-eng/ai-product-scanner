const clean = value => String(value || "").trim();

export async function lookupBarcode(rawCode) {
  const code = clean(rawCode).replace(/\s/g, "");
  if (!/^\d{8,14}$/.test(code)) return null;

  // Food databases cover EAN/JAN codes commonly printed on packaged food.
  try {
    const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_ja,brands,quantity,code`, {headers:{"Accept":"application/json"}});
    if (response.ok) {
      const data = await response.json();
      const p = data?.product;
      const name = clean(p?.product_name_ja) || clean(p?.product_name);
      if (data?.status === 1 && name) return {name,brand:clean(p.brands),detail:clean(p.quantity),source:"Open Food Facts"};
    }
  } catch (error) {
    // Continue to the next public catalogue.
  }

  // ISBN-13 / ISBN-10 lookup for books.
  if (code.length === 13 || code.length === 10) {
    try {
      const response = await fetch(`https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(code)}`);
      if (response.ok) {
        const data = await response.json();
        const info = data?.items?.[0]?.volumeInfo;
        if (info?.title) return {name:info.title,brand:info.publisher || "",detail:(info.authors || []).join(", "),source:"Google Books"};
      }
    } catch (error) {
      // No matching book record.
    }
  }
  return null;
}
