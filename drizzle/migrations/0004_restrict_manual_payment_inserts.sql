DROP POLICY IF EXISTS "Anyone can create manual payment" ON public.manual_payments;
CREATE POLICY "Anyone can create manual payment" ON public.manual_payments
FOR INSERT TO anon, authenticated
WITH CHECK (
  buyer_email IS NOT NULL AND length(buyer_email) BETWEEN 3 AND 320
  AND buyer_name IS NOT NULL AND length(buyer_name) BETWEEN 1 AND 200
  AND amount_usd IS NOT NULL AND amount_usd >= 0
  AND status IN ('pending', 'spei_sin_confirmar')
  AND verified_at IS NULL AND verified_by IS NULL
);