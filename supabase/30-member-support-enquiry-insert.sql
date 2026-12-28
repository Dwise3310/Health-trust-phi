-- Sure Health · 30 · allow signed-in members to submit private support enquiries
-- RLS already limits user_id to auth.uid(). This grants INSERT only on the
-- four fields accepted by the member Support form. No SELECT/UPDATE/DELETE
-- access is granted, and anonymous submissions stay disabled.

grant insert (name,email,message,user_id)
on table public.enquiries
to authenticated;

revoke insert on table public.enquiries from anon;
revoke insert (name,email,message,user_id) on table public.enquiries from anon;
