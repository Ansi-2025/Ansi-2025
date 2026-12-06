CREATE INDEX IF NOT EXISTS idx_pedidos_telefone_cliente_digits
  ON public.pedidos ((regexp_replace(COALESCE(telefone_cliente, ''), '[^0-9]', '', 'g')));

CREATE INDEX IF NOT EXISTS idx_pedidos_whatsapp_digits
  ON public.pedidos ((regexp_replace(COALESCE(whatsapp, ''), '[^0-9]', '', 'g')));

CREATE OR REPLACE FUNCTION public.find_orders_by_whatsapp(p_phone_digits text)
RETURNS TABLE (
  id uuid,
  status public.pedido_status,
  created_at timestamptz,
  status_atualizado_em timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id, p.status, p.created_at, p.status_atualizado_em
  FROM public.pedidos AS p
  WHERE regexp_replace(COALESCE(p.telefone_cliente, ''), '[^0-9]', '', 'g')
      IN (p_phone_digits, '55' || p_phone_digits)
    OR regexp_replace(COALESCE(p.whatsapp, ''), '[^0-9]', '', 'g')
      IN (p_phone_digits, '55' || p_phone_digits)
  ORDER BY p.created_at DESC
  LIMIT 50;
$$;

REVOKE ALL ON FUNCTION public.find_orders_by_whatsapp(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_orders_by_whatsapp(text) TO service_role;
