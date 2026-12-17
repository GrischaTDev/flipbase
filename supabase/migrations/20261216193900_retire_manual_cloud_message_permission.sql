begin;

-- No separately grantable or revocable Cloud message permission.
drop function public.marketplace_approve_cloud_messages(uuid, uuid, text);
drop function public.marketplace_revoke_cloud_messages(uuid, uuid, bigint);

commit;
