DROP POLICY IF EXISTS "public read drip config" ON public.newsletter_drip_config;
DROP POLICY IF EXISTS "Authenticated can read indexing events" ON public.indexing_events;
DROP POLICY IF EXISTS "Authenticated read marketing drips" ON public.marketing_drip_config;
DROP POLICY IF EXISTS "read digital delivery config" ON public.digital_delivery_config;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = _user_id
      AND role = _role
      AND (_user_id = auth.uid() OR auth.role() = 'service_role')
  )
$function$;