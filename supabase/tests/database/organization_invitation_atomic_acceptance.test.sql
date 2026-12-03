BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

SELECT extensions.ok(NOT has_function_privilege('anon','public.accept_organization_invitation(uuid,uuid)','EXECUTE'),'anonymous cannot impersonate an invitee');
SELECT extensions.ok(NOT has_function_privilege('authenticated','public.accept_organization_invitation(uuid,uuid)','EXECUTE'),'browser cannot impersonate an invitee');
SELECT extensions.ok(has_function_privilege('service_role','public.accept_organization_invitation(uuid,uuid)','EXECUTE'),'server can accept authenticated actor');
INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
SELECT ('ab130300-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
'authenticated','authenticated','invite-atomic-'||n||'@local.test',now(),'{}','{}',now(),now()
FROM generate_series(1,8)n;
INSERT INTO public.organizations(id,name,username,type,join_code)
VALUES('ab130310-0000-4000-8000-000000000001','Synthetic atomic invitations','atomic-invitations-audit','school','932032');
INSERT INTO public.organization_members(organization_id,user_id,role,status)
VALUES('ab130310-0000-4000-8000-000000000001','ab130300-0000-4000-8000-000000000001','admin','active');
INSERT INTO public.organization_invitations(organization_id,email,role,token,invited_by)
SELECT 'ab130310-0000-4000-8000-000000000001','invite-atomic-'||n||'@local.test','staff',
('ab130320-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'ab130300-0000-4000-8000-000000000001' FROM generate_series(2,8)n;
CREATE FUNCTION pg_temp.accept_invite(n integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.accept_organization_invitation(
 ('ab130300-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 ('ab130320-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid)
$$;

SELECT extensions.is(pg_temp.accept_invite(2)->>'status','accepted','new invitation accepts');
SELECT extensions.is((SELECT role::text FROM public.organization_members WHERE user_id='ab130300-0000-4000-8000-000000000002'),'staff','new invite grants staff');
SELECT extensions.is(pg_temp.accept_invite(2)->>'status','accepted','retry returns committed success');
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE user_id='ab130300-0000-4000-8000-000000000002'),1::bigint,'retry creates no duplicate');

UPDATE public.organization_invitations SET status='cancelled' WHERE token='ab130320-0000-4000-8000-000000000003';
SELECT extensions.is(pg_temp.accept_invite(3)->>'status','invalid','cancelled invitation refused');
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE user_id='ab130300-0000-4000-8000-000000000003'),0::bigint,'cancelled invitation never grants access');

UPDATE public.organization_invitations SET expires_at=now()-interval '1 second' WHERE token='ab130320-0000-4000-8000-000000000004';
SELECT extensions.is(pg_temp.accept_invite(4)->>'status','expired','expiry checked in transaction');
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE user_id='ab130300-0000-4000-8000-000000000004'),0::bigint,'expired invitation never grants access');

SELECT extensions.is(public.accept_organization_invitation('ab130300-0000-4000-8000-000000000003','ab130320-0000-4000-8000-000000000005')->>'status','email_mismatch','database rechecks actor email');
INSERT INTO public.organization_members(organization_id,user_id,role,status)
VALUES('ab130310-0000-4000-8000-000000000001','ab130300-0000-4000-8000-000000000005','member','active');
SELECT extensions.is((SELECT status FROM public.organization_invitations WHERE token='ab130320-0000-4000-8000-000000000005'),'pending','joining as member preserves staff invitation');
SELECT extensions.is(pg_temp.accept_invite(5)->>'status','accepted','existing member accepts promotion');
SELECT extensions.is((SELECT role::text FROM public.organization_members WHERE user_id='ab130300-0000-4000-8000-000000000005'),'staff','promotion committed with acceptance');

INSERT INTO public.organization_members(organization_id,user_id,role,status)
VALUES('ab130310-0000-4000-8000-000000000001','ab130300-0000-4000-8000-000000000006','member','inactive');
SELECT extensions.is(pg_temp.accept_invite(6)->>'status','membership_inactive','inactive membership never revived');
SELECT extensions.is((SELECT status FROM public.organization_invitations WHERE token='ab130320-0000-4000-8000-000000000006'),'pending','inactive member invite remains pending');

-- Force the last write to fail and prove the membership insert rolls back too.
CREATE FUNCTION pg_temp.reject_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.token='ab130320-0000-4000-8000-000000000007' AND NEW.status='accepted' THEN
  RAISE EXCEPTION 'synthetic acceptance failure' USING ERRCODE='P0001';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER audit_reject_acceptance BEFORE UPDATE ON public.organization_invitations
FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_acceptance();
SELECT extensions.throws_ok($$SELECT pg_temp.accept_invite(7)$$,'P0001','synthetic acceptance failure','failed final write aborts transaction');
SELECT extensions.is((SELECT count(*) FROM public.organization_members WHERE user_id='ab130300-0000-4000-8000-000000000007'),0::bigint,'failed acceptance leaves no granted membership');
SELECT extensions.is((SELECT status FROM public.organization_invitations WHERE token='ab130320-0000-4000-8000-000000000007'),'pending','failed acceptance leaves invitation pending');

INSERT INTO public.organization_members(organization_id,user_id,role,status)
VALUES('ab130310-0000-4000-8000-000000000001','ab130300-0000-4000-8000-000000000008','admin','active');
SELECT extensions.is(pg_temp.accept_invite(8)->>'status','accepted','higher role can accept lower invitation');
SELECT extensions.is((SELECT role::text FROM public.organization_members WHERE user_id='ab130300-0000-4000-8000-000000000008'),'admin','higher role preserved');
SELECT * FROM extensions.finish();
ROLLBACK;
