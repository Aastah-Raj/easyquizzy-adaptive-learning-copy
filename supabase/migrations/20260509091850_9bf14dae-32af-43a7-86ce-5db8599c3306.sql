
revoke all on function public.award_xp(uuid,int,text,uuid) from public;
revoke all on function public.award_xp(uuid,int,text,uuid) from anon;
grant execute on function public.award_xp(uuid,int,text,uuid) to authenticated;
