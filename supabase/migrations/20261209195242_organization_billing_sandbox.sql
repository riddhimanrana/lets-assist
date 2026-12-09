-- Proposed monthly estimates and isolated Stripe sandbox receipts for org-to-platform billing.
CREATE TABLE private.organization_plugin_monthly_prices (
  plugin_key text PRIMARY KEY,
  usd_cents integer NOT NULL CHECK (usd_cents >= 0)
);
INSERT INTO private.organization_plugin_monthly_prices VALUES ('dvhs-csf', 1000);

CREATE TABLE private.organization_test_checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  period date NOT NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  quote jsonb NOT NULL,
  return_origin text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (date_trunc('second', now()) + interval '2 hours'),
  session_id text UNIQUE,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','paid','expired'))
);
CREATE UNIQUE INDEX organization_test_checkout_period
  ON private.organization_test_checkouts (organization_id, period) WHERE state <> 'expired';

CREATE TABLE private.organization_test_checkout_events (
  event_id text PRIMARY KEY,
  checkout_id uuid NOT NULL REFERENCES private.organization_test_checkouts(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('paid','expired')),
  received_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.organization_plugin_monthly_prices, private.organization_test_checkouts,
  private.organization_test_checkout_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON private.organization_plugin_monthly_prices TO service_role;
GRANT SELECT, INSERT, UPDATE ON private.organization_test_checkouts TO service_role;
GRANT SELECT, INSERT ON private.organization_test_checkout_events TO service_role;
ALTER TABLE private.organization_plugin_monthly_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.organization_test_checkouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.organization_test_checkout_events ENABLE ROW LEVEL SECURITY;

-- A read returns the current quote. A reservation must match the quote the admin reviewed.
CREATE FUNCTION public.organization_billing_estimate(
  p_actor uuid, p_identifier text, p_reviewed_quote text DEFAULT NULL, p_return_origin text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  org record;
  period_start date := date_trunc('month', now() AT TIME ZONE 'UTC')::date;
  free_members constant integer := 100;
  member_rate constant integer := 20;
  member_count bigint;
  member_cents bigint;
  plugin_lines jsonb;
  plugin_cents bigint;
  custom_required boolean;
  quote jsonb;
  checkout private.organization_test_checkouts%ROWTYPE;
BEGIN
  SELECT o.id, o.name INTO org FROM public.organizations o
  JOIN public.organization_members m ON m.organization_id=o.id AND m.user_id=p_actor
  WHERE (CASE WHEN p_identifier ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN o.id=p_identifier::uuid ELSE o.username=p_identifier END)
    AND m.status='active' AND m.role='admin'
  FOR SHARE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization billing access denied' USING ERRCODE='42501'; END IF;

  IF p_reviewed_quote IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('org-test-checkout:' || org.id::text, 0));
  END IF;

  SELECT count(*) INTO member_count FROM public.organization_members
   WHERE organization_id=org.id AND status='active';
  member_cents := greatest(member_count-free_members,0)*member_rate;

  -- Only disclose an offered price for a global or currently entitled plugin.
  -- A forced install is sponsored. Unknown enabled installs require a custom quote.
  WITH eligible AS (
    SELECT p.key, p.name, (a.is_accessible IS TRUE AND i.id IS NOT NULL) AS installed,
      coalesce(a.entitlement_is_forced AND a.entitlement_active,false) AS sponsored, price.usd_cents
    FROM public.plugins p
    LEFT JOIN public.organization_plugin_access a ON a.organization_id=org.id AND a.plugin_key=p.key
    LEFT JOIN public.organization_plugin_installs i ON i.organization_id=org.id AND i.plugin_key=p.key
    LEFT JOIN private.organization_plugin_monthly_prices price ON price.plugin_key=p.key
    WHERE p.is_active AND p.key <> 'dv-speech-debate'
      AND (p.visibility='global' OR a.entitlement_active IS TRUE)
      AND (price.plugin_key IS NOT NULL OR (a.is_accessible IS TRUE AND i.id IS NOT NULL))
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('key',key,'name',name,'installed',installed,
       'sponsored',sponsored,'cents',CASE WHEN sponsored THEN 0 ELSE usd_cents END) ORDER BY key),'[]'::jsonb),
    coalesce(sum(usd_cents) FILTER (WHERE installed AND NOT sponsored),0),
    coalesce(bool_or(installed AND NOT sponsored AND usd_cents IS NULL),false)
    INTO plugin_lines, plugin_cents, custom_required FROM eligible;

  quote := jsonb_build_object('period',period_start,'activeMembers',member_count,'includedMembers',free_members,
    'unitCents',member_rate,'membershipCents',member_cents,'plugins',plugin_lines,'pluginCents',plugin_cents,
    'subtotalCents',member_cents+plugin_cents,'customRequired',custom_required);
  -- An unbound session URL was never handed to an admin. After its fixed Stripe
  -- expiry it is safe to replace even if Stripe timed out during creation.
  IF p_reviewed_quote IS NOT NULL THEN
    UPDATE private.organization_test_checkouts SET state='expired'
      WHERE organization_id=org.id AND period=period_start AND state='open'
        AND session_id IS NULL AND expires_at <= now();
  END IF;
  SELECT c.* INTO checkout FROM private.organization_test_checkouts c
    WHERE c.organization_id=org.id AND c.period=period_start AND c.state <> 'expired'
      AND NOT (c.state='open' AND c.session_id IS NULL AND c.expires_at <= now());

  IF p_reviewed_quote IS NOT NULL THEN
    IF p_reviewed_quote <> md5(quote::text) OR (checkout.id IS NOT NULL AND checkout.quote <> quote) THEN
      RAISE EXCEPTION 'Estimate changed' USING ERRCODE='P0001';
    END IF;
    IF custom_required OR member_cents+plugin_cents NOT BETWEEN 50 AND 99999999 OR p_return_origin IS NULL THEN
      RAISE EXCEPTION 'Estimate ineligible for test checkout' USING ERRCODE='22023';
    END IF;
    IF checkout.id IS NULL THEN
      INSERT INTO private.organization_test_checkouts(organization_id,period,created_by,quote,return_origin)
        VALUES(org.id,period_start,p_actor,quote,p_return_origin) RETURNING * INTO checkout;
    END IF;
  END IF;
  RETURN jsonb_build_object('id',org.id,'name',org.name,'quote',quote,'revision',md5(quote::text),
    'checkout',CASE WHEN checkout.id IS NULL THEN NULL ELSE jsonb_build_object('id',checkout.id,
      'state',checkout.state,'sessionId',checkout.session_id,'origin',checkout.return_origin,
      'expiresAt',extract(epoch FROM checkout.expires_at)::bigint,'subtotalCents',(checkout.quote->>'subtotalCents')::bigint,
      'matchesQuote',checkout.quote=quote) END);
END;
$$;
REVOKE ALL ON FUNCTION public.organization_billing_estimate(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.organization_billing_estimate(uuid,text,text,text) TO service_role;

-- Bind the exact test session before redirect. A signed terminal event may win this race.
CREATE FUNCTION public.record_organization_test_session(
  p_checkout uuid, p_org uuid, p_session text, p_cents bigint, p_event text, p_outcome text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  checkout private.organization_test_checkouts%ROWTYPE;
  receipt private.organization_test_checkout_events%ROWTYPE;
BEGIN
  SELECT * INTO STRICT checkout FROM private.organization_test_checkouts
    WHERE id=p_checkout AND organization_id=p_org FOR UPDATE;
  IF p_session IS NULL OR p_session NOT LIKE 'cs\_test\_%'
     OR (checkout.session_id IS NOT NULL AND checkout.session_id IS DISTINCT FROM p_session)
     OR (checkout.quote->>'subtotalCents')::bigint IS DISTINCT FROM p_cents THEN
    RAISE EXCEPTION 'Test checkout session mismatch';
  END IF;
  IF p_event IS NULL AND p_outcome IS NULL THEN
    IF checkout.state <> 'open' OR checkout.expires_at <= now() THEN
      RAISE EXCEPTION 'Test checkout is closed';
    END IF;
    UPDATE private.organization_test_checkouts SET session_id=p_session WHERE id=p_checkout AND session_id IS NULL;
    RETURN;
  END IF;
  IF p_event IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('paid','expired') THEN
    RAISE EXCEPTION 'Invalid test checkout event';
  END IF;
  INSERT INTO private.organization_test_checkout_events(event_id,checkout_id,session_id,outcome)
    VALUES (p_event,p_checkout,p_session,p_outcome) ON CONFLICT (event_id) DO NOTHING;
  SELECT * INTO STRICT receipt FROM private.organization_test_checkout_events WHERE event_id=p_event;
  IF (receipt.checkout_id,receipt.session_id,receipt.outcome) IS DISTINCT FROM (p_checkout,p_session,p_outcome)
     OR (checkout.state <> 'open' AND checkout.state <> p_outcome) THEN
    RAISE EXCEPTION 'Conflicting test checkout receipt';
  END IF;
  UPDATE private.organization_test_checkouts SET state=p_outcome, session_id=p_session WHERE id=p_checkout;
END;
$$;
REVOKE ALL ON FUNCTION public.record_organization_test_session(uuid,uuid,text,bigint,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_organization_test_session(uuid,uuid,text,bigint,text,text) TO service_role;
