-- Grant minimum required table and RPC permissions to authenticated users.
-- Row Level Security (RLS) policies remain enforced on every table.

grant usage on schema public to authenticated, anon;

grant select, update on public.profiles to authenticated;
grant select, delete on public.connections to authenticated;
grant select on public.intro_requests to authenticated;
grant select on public.intro_chats to authenticated;
grant select, insert on public.intro_messages to authenticated;

grant execute on function public.are_connected(uuid, uuid) to authenticated;
grant execute on function public.create_ble_token() to authenticated;
grant execute on function public.complete_ble_handshake(text) to authenticated;
grant execute on function public.request_intro(uuid, uuid, text) to authenticated;
grant execute on function public.respond_intro_mediator(uuid, boolean, text) to authenticated;
grant execute on function public.respond_intro_target(uuid, boolean) to authenticated;
grant execute on function public.get_my_intro_chats() to authenticated;
grant execute on function public.get_network_graph() to authenticated;
