DROP POLICY IF EXISTS "Anyone can read products" ON public.digital_products;
CREATE POLICY "Anyone can read active products" ON public.digital_products
  FOR SELECT TO anon, authenticated USING (active = true);

REVOKE SELECT ON public.digital_products FROM anon, authenticated;
GRANT SELECT (id, sku, name, description, learner_language, target_language, price_usd, price_pen, cover_image_url, is_upsell, active, sort_order, created_at, updated_at, bonus_name, hotmart_url, store_enabled, excluded_countries, store_excluded_countries, hotmart_excluded_countries, price_usd_latam, is_physical, price_usd_tienda, sku_aliases, local_prices, hotmart_urls_by_country, hotmart_prices_by_country, bonus_titles, gallery_images, gallery_metadata, rating, review_count, local_usd_prices, compare_at_price_usd, compare_at_price_usd_latam, compare_at_price_usd_tienda, compare_at_price_pen, local_compare_at_prices) ON public.digital_products TO anon, authenticated;
GRANT ALL ON public.digital_products TO service_role;