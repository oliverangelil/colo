-- Store GPS coordinates (met_lat, met_lng) alongside met_location on connections.

alter table public.connections
  add column if not exists met_lat double precision,
  add column if not exists met_lng double precision;

drop function if exists public.complete_ble_handshake(text, text);

create or replace function public.complete_ble_handshake(
  p_peer_token text,
  p_met_location text default '',
  p_met_lat double precision default null,
  p_met_lng double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_peer_id uuid;
  v_a uuid;
  v_b uuid;
  v_conn_id uuid;
  v_me public.profiles%rowtype;
  v_peer public.profiles%rowtype;
  v_shared_tags text[];
  v_shared_skills text[];
  v_shared_hobbies text[];
  v_my_comp uuid[];
  v_peer_comp uuid[];
  v_merged boolean := false;
  v_size_before int := 1;
  v_size_after int := 1;
  v_location text := trim(coalesce(p_met_location, ''));
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if length(v_location) = 0 then
    raise exception 'Meeting location is required';
  end if;

  select user_id into v_peer_id
  from public.ble_tokens
  where token = p_peer_token
    and expires_at > now()
    and used_at is null
  for update;

  if v_peer_id is null then
    raise exception 'Invalid or expired proximity token';
  end if;

  if v_peer_id = v_uid then
    raise exception 'Cannot connect with yourself';
  end if;

  v_my_comp := public.get_component_members(v_uid);
  v_peer_comp := public.get_component_members(v_peer_id);
  v_size_before := coalesce(array_length(v_my_comp, 1), 1);

  if not (v_peer_id = any(v_my_comp)) then
    v_merged := true;
    v_size_after := v_size_before + coalesce(array_length(v_peer_comp, 1), 1);
  else
    v_size_after := v_size_before;
  end if;

  v_a := least(v_uid, v_peer_id);
  v_b := greatest(v_uid, v_peer_id);

  insert into public.connections (
    user_a,
    user_b,
    met_location,
    met_lat,
    met_lng,
    merged_subgraph_from,
    merged_subgraph_to
  )
  values (
    v_a,
    v_b,
    v_location,
    p_met_lat,
    p_met_lng,
    case when v_merged and v_size_before > 1 and coalesce(array_length(v_peer_comp, 1), 1) > 1 then v_size_before else null end,
    case when v_merged and v_size_before > 1 and coalesce(array_length(v_peer_comp, 1), 1) > 1 then v_size_after else null end
  )
  on conflict (user_a, user_b) do nothing
  returning id into v_conn_id;

  update public.ble_tokens
  set used_at = now()
  where token = p_peer_token;

  select * into v_me from public.profiles where id = v_uid;
  select * into v_peer from public.profiles where id = v_peer_id;

  select coalesce(array_agg(distinct x), '{}')
  into v_shared_tags
  from unnest(v_me.tags) x
  where lower(x) = any(select lower(y) from unnest(v_peer.tags) y);

  select coalesce(array_agg(distinct x), '{}')
  into v_shared_skills
  from unnest(v_me.skills) x
  where lower(x) = any(select lower(y) from unnest(v_peer.skills) y);

  select coalesce(array_agg(distinct x), '{}')
  into v_shared_hobbies
  from unnest(v_me.hobbies) x
  where lower(x) = any(select lower(y) from unnest(v_peer.hobbies) y);

  return jsonb_build_object(
    'connected_user_id', v_peer_id,
    'already_connected', v_conn_id is null,
    'peer_name', v_peer.full_name,
    'met_location', v_location,
    'met_lat', p_met_lat,
    'met_lng', p_met_lng,
    'subgraph_merge', jsonb_build_object(
      'merged', v_merged and v_conn_id is not null,
      'size_before', v_size_before,
      'size_after', v_size_after
    ),
    'overlaps', jsonb_build_object(
      'shared_tags', to_jsonb(v_shared_tags),
      'shared_skills', to_jsonb(v_shared_skills),
      'shared_hobbies', to_jsonb(v_shared_hobbies),
      'same_city', (length(trim(v_me.city)) > 0 and lower(trim(v_me.city)) = lower(trim(v_peer.city))),
      'city', case when length(trim(v_me.city)) > 0 and lower(trim(v_me.city)) = lower(trim(v_peer.city)) then v_me.city else null end,
      'same_nationality', (length(trim(v_me.nationality)) > 0 and lower(trim(v_me.nationality)) = lower(trim(v_peer.nationality))),
      'nationality', case when length(trim(v_me.nationality)) > 0 and lower(trim(v_me.nationality)) = lower(trim(v_peer.nationality)) then v_me.nationality else null end
    )
  );
end;
$$;

grant execute on function public.complete_ble_handshake(text, text, double precision, double precision) to authenticated;
