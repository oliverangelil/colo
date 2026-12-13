-- v1.1 High-Value Features:
-- 1. Subgraph Counters (my_subgraph_size, total_subgraphs)
-- 2. Privacy-Safe Subgraph Activity Log
-- 3. Instant Shared Overlaps on Handshake
-- 4. Per-Attribute 2nd-Degree Privacy Toggles
-- 5. Connection Memory (met_location + created_at)
-- 6. Positive Intro Appreciation & Connector Score
-- 7. Optional Profile Fields (job, nationality, skills, hobbies)

-- ============================================================================
-- 1. PROFILE FIELDS & PER-ATTRIBUTE PRIVACY TOGGLES
-- ============================================================================
alter table public.profiles
  add column if not exists job text not null default '',
  add column if not exists nationality text not null default '',
  add column if not exists skills text[] not null default '{}',
  add column if not exists hobbies text[] not null default '{}',
  add column if not exists second_degree_visibility jsonb not null default
    '{"headline":true,"bio":true,"city":true,"tags":true,"job":true,"nationality":false,"skills":true,"hobbies":true}'::jsonb;

-- ============================================================================
-- 2. CONNECTION MEMORY (WHERE WE MET)
-- ============================================================================
alter table public.connections
  add column if not exists met_location text not null default '';

-- ============================================================================
-- 3. POSITIVE INTRO APPRECIATION (CONNECTOR SIGNAL)
-- ============================================================================
create table if not exists public.intro_appreciations (
  id uuid primary key default gen_random_uuid(),
  intro_request_id uuid not null references public.intro_requests (id) on delete cascade,
  from_user_id uuid not null references public.profiles (id) on delete cascade,
  mediator_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint intro_appreciations_unique unique (intro_request_id, from_user_id)
);

create index if not exists intro_appreciations_mediator_idx
  on public.intro_appreciations (mediator_id);

alter table public.intro_appreciations enable row level security;

drop policy if exists "Users can view appreciations they gave or received" on public.intro_appreciations;
create policy "Users can view appreciations they gave or received"
  on public.intro_appreciations for select
  using (auth.uid() = from_user_id or auth.uid() = mediator_id);

grant select on public.intro_appreciations to authenticated;

create or replace function public.appreciate_intro(p_intro_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.intro_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_req
  from public.intro_requests
  where id = p_intro_request_id
    and status = 'accepted'
    and v_uid in (requester_id, target_id);

  if not found then
    raise exception 'Accepted intro not found';
  end if;

  if not public.are_connected(v_req.requester_id, v_req.target_id) then
    raise exception 'You can appreciate an intro after meeting in person';
  end if;

  insert into public.intro_appreciations (intro_request_id, from_user_id, mediator_id)
  values (v_req.id, v_uid, v_req.mediator_id)
  on conflict (intro_request_id, from_user_id) do nothing;

  return true;
end;
$$;

grant execute on function public.appreciate_intro(uuid) to authenticated;

-- ============================================================================
-- 4. UPDATED HANDSHAKE RPC: MET LOCATION + INSTANT SHARED OVERLAPS
-- ============================================================================
drop function if exists public.complete_ble_handshake(text);

create or replace function public.complete_ble_handshake(
  p_peer_token text,
  p_met_location text default ''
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
begin
  if v_uid is null then
    raise exception 'Not authenticated';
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

  v_a := least(v_uid, v_peer_id);
  v_b := greatest(v_uid, v_peer_id);

  insert into public.connections (user_a, user_b, met_location)
  values (v_a, v_b, trim(coalesce(p_met_location, '')))
  on conflict (user_a, user_b) do nothing
  returning id into v_conn_id;

  update public.ble_tokens
  set used_at = now()
  where token = p_peer_token;

  -- Compute instant shared overlaps between the two users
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
    'met_location', trim(coalesce(p_met_location, '')),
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

grant execute on function public.complete_ble_handshake(text, text) to authenticated;

-- ============================================================================
-- 5. UPDATED NETWORK GRAPH RPC: SUBGRAPH STATS, PRIVACY TOGGLES, MEMORY, SCORE
-- ============================================================================
create or replace function public.get_network_graph()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_nodes jsonb;
  v_edges jsonb;
  v_total_nodes int := 0;
  v_total_subgraphs int := 0;
  v_my_subgraph_size int := 0;
  v_visited uuid[] := '{}';
  v_queue uuid[];
  v_curr uuid;
  v_comp_size int;
  v_has_me boolean;
  v_seed uuid;
  v_neighbors uuid[];
  v_n uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Compute exact connected components (subgraphs) via BFS
  for v_seed in select id from public.profiles loop
    v_total_nodes := v_total_nodes + 1;
    if v_seed = any(v_visited) then
      continue;
    end if;

    v_total_subgraphs := v_total_subgraphs + 1;
    v_queue := array[v_seed];
    v_visited := array_append(v_visited, v_seed);
    v_comp_size := 0;
    v_has_me := false;

    while coalesce(array_length(v_queue, 1), 0) > 0 loop
      v_curr := v_queue[1];
      v_queue := v_queue[2:array_length(v_queue, 1)];
      v_comp_size := v_comp_size + 1;
      if v_curr = v_uid then
        v_has_me := true;
      end if;

      select coalesce(array_agg(nb), '{}')
      into v_neighbors
      from (
        select user_b as nb from public.connections where user_a = v_curr
        union
        select user_a as nb from public.connections where user_b = v_curr
      ) sub;

      foreach v_n in array v_neighbors loop
        if not (v_n = any(v_visited)) then
          v_visited := array_append(v_visited, v_n);
          v_queue := array_append(v_queue, v_n);
        end if;
      end loop;
    end loop;

    if v_has_me then
      v_my_subgraph_size := v_comp_size;
    end if;
  end loop;

  with recursive
  adj as (
    select user_a as u, user_b as v from public.connections
    union all
    select user_b as u, user_a as v from public.connections
  ),
  bfs(user_id, degree, path) as (
    select v_uid, 0, array[v_uid]
    union all
    select a.v, b.degree + 1, b.path || a.v
    from bfs b
    join adj a on a.u = b.user_id
    where not (a.v = any(b.path))
      and b.degree < 6
  ),
  distances as (
    select user_id, min(degree) as degree
    from bfs
    group by user_id
  ),
  all_users as (
    select
      p.id as real_id,
      coalesce(d.degree, 99) as degree,
      case
        when coalesce(d.degree, 99) <= 2 then p.id::text
        else 'anon_' || substr(encode(digest(p.id::text || ':' || v_uid::text, 'sha256'), 'hex'), 1, 12)
      end as public_id
    from public.profiles p
    left join distances d on d.user_id = p.id
  ),
  mutuals as (
    select
      a2.v as second_degree_id,
      array_agg(distinct a1.v) as mutual_ids
    from adj a1
    join adj a2 on a2.u = a1.v
    join distances d2 on d2.user_id = a2.v and d2.degree = 2
    where a1.u = v_uid
    group by a2.v
  ),
  my_conns as (
    select
      case when user_a = v_uid then user_b else user_a end as peer_id,
      created_at as met_at,
      met_location
    from public.connections
    where user_a = v_uid or user_b = v_uid
  ),
  appreciations as (
    select mediator_id, count(*)::int as cnt
    from public.intro_appreciations
    group by mediator_id
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', au.public_id,
        'degree', au.degree,
        'full_name', case when au.degree <= 1 then p.full_name else null end,
        'avatar_url', case when au.degree <= 1 then p.avatar_url else null end,
        'headline', case
          when au.degree <= 1 then p.headline
          when au.degree = 2 and coalesce((p.second_degree_visibility ->> 'headline')::boolean, true) then p.headline
          else null
        end,
        'bio', case
          when au.degree <= 1 then p.bio
          when au.degree = 2 and coalesce((p.second_degree_visibility ->> 'bio')::boolean, true) then p.bio
          else null
        end,
        'city', case
          when au.degree <= 1 then p.city
          when au.degree = 2 and coalesce((p.second_degree_visibility ->> 'city')::boolean, true) then p.city
          else null
        end,
        'tags', case
          when au.degree <= 1 then to_jsonb(p.tags)
          when au.degree = 2 and coalesce((p.second_degree_visibility ->> 'tags')::boolean, true) then to_jsonb(p.tags)
          else null
        end,
        'job', case
          when au.degree <= 1 then p.job
          when au.degree = 2 and coalesce((p.second_degree_visibility ->> 'job')::boolean, true) then p.job
          else null
        end,
        'nationality', case
          when au.degree <= 1 then p.nationality
          when au.degree = 2 and coalesce((p.second_degree_visibility ->> 'nationality')::boolean, false) then p.nationality
          else null
        end,
        'skills', case
          when au.degree <= 1 then to_jsonb(p.skills)
          when au.degree = 2 and coalesce((p.second_degree_visibility ->> 'skills')::boolean, true) then to_jsonb(p.skills)
          else null
        end,
        'hobbies', case
          when au.degree <= 1 then to_jsonb(p.hobbies)
          when au.degree = 2 and coalesce((p.second_degree_visibility ->> 'hobbies')::boolean, true) then to_jsonb(p.hobbies)
          else null
        end,
        'mutual_ids', case when au.degree = 2 then to_jsonb(coalesce(m.mutual_ids, '{}'::uuid[])) else null end,
        'met_at', case when au.degree = 1 then mc.met_at else null end,
        'met_location', case when au.degree = 1 then mc.met_location else null end,
        'appreciation_count', case when au.degree <= 1 then coalesce(ap.cnt, 0) else null end
      )
    ), '[]'::jsonb),
    (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'source', au_a.public_id,
          'target', au_b.public_id
        )
      ), '[]'::jsonb)
      from public.connections c
      join all_users au_a on au_a.real_id = c.user_a
      join all_users au_b on au_b.real_id = c.user_b
    )
  into v_nodes, v_edges
  from all_users au
  join public.profiles p on p.id = au.real_id
  left join mutuals m on m.second_degree_id = au.real_id
  left join my_conns mc on mc.peer_id = au.real_id
  left join appreciations ap on ap.mediator_id = au.real_id;

  return jsonb_build_object(
    'nodes', v_nodes,
    'edges', v_edges,
    'stats', jsonb_build_object(
      'my_subgraph_size', v_my_subgraph_size,
      'total_subgraphs', v_total_subgraphs,
      'total_nodes', v_total_nodes
    )
  );
end;
$$;

-- ============================================================================
-- 6. PRIVACY-SAFE SUBGRAPH ACTIVITY LOG RPC
-- ============================================================================
create or replace function public.get_subgraph_activity()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_visited uuid[] := array[auth.uid()];
  v_queue uuid[] := array[auth.uid()];
  v_curr uuid;
  v_neighbors uuid[];
  v_n uuid;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Find all users in caller's connected component
  while coalesce(array_length(v_queue, 1), 0) > 0 loop
    v_curr := v_queue[1];
    v_queue := v_queue[2:array_length(v_queue, 1)];

    select coalesce(array_agg(nb), '{}')
    into v_neighbors
    from (
      select user_b as nb from public.connections where user_a = v_curr
      union
      select user_a as nb from public.connections where user_b = v_curr
    ) sub;

    foreach v_n in array v_neighbors loop
      if not (v_n = any(v_visited)) then
        v_visited := array_append(v_visited, v_n);
        v_queue := array_append(v_queue, v_n);
      end if;
    end loop;
  end loop;

  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
  into v_result
  from (
    select
      c.created_at,
      jsonb_build_object(
        'id', c.id,
        'created_at', c.created_at,
        'met_location', c.met_location,
        'label_a', case
          when c.user_a = v_uid then 'You'
          when public.are_connected(v_uid, c.user_a) then pa.full_name
          else 'Someone in your subgraph'
        end,
        'label_b', case
          when c.user_b = v_uid then 'You'
          when public.are_connected(v_uid, c.user_b) then pb.full_name
          else 'someone new'
        end
      ) as item
    from public.connections c
    join public.profiles pa on pa.id = c.user_a
    join public.profiles pb on pb.id = c.user_b
    where c.user_a = any(v_visited)
      and c.user_b = any(v_visited)
    order by c.created_at desc
    limit 20
  ) sub;

  return v_result;
end;
$$;

grant execute on function public.get_subgraph_activity() to authenticated;

-- ============================================================================
-- 7. UPDATE get_my_meetups TO INCLUDE APPRECIATION STATUS
-- ============================================================================
create or replace function public.get_my_meetups()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select coalesce(jsonb_agg(row_data order by updated_at desc), '[]'::jsonb)
  into v_result
  from (
    select
      r.updated_at,
      jsonb_build_object(
        'intro_request_id', r.id,
        'created_at', r.created_at,
        'requester_id', r.requester_id,
        'mediator_id', r.mediator_id,
        'target_id', r.target_id,
        'ac_connected', public.are_connected(r.requester_id, r.target_id),
        'i_appreciated', exists (
          select 1 from public.intro_appreciations a
          where a.intro_request_id = r.id and a.from_user_id = v_uid
        ),
        'mediator_name', pm.full_name,
        'requester_display_name',
          case
            when v_uid = r.requester_id or v_uid = r.mediator_id or public.are_connected(r.requester_id, r.target_id)
              then pr.full_name
            else 'Connection of ' || pm.full_name
          end,
        'target_display_name',
          case
            when v_uid = r.target_id or v_uid = r.mediator_id or public.are_connected(r.requester_id, r.target_id)
              then pt.full_name
            else 'Connection of ' || pm.full_name
          end,
        'proposals', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', mp.id,
              'intro_request_id', mp.intro_request_id,
              'proposer_id', mp.proposer_id,
              'proposed_at', mp.proposed_at,
              'location_name', mp.location_name,
              'recognition_cue', mp.recognition_cue,
              'status', mp.status,
              'created_at', mp.created_at
            ) order by mp.created_at desc
          )
          from public.meetup_proposals mp
          where mp.intro_request_id = r.id
        ), '[]'::jsonb)
      ) as row_data
    from public.intro_requests r
    join public.profiles pr on pr.id = r.requester_id
    join public.profiles pm on pm.id = r.mediator_id
    join public.profiles pt on pt.id = r.target_id
    where r.status = 'accepted'
      and v_uid in (r.requester_id, r.mediator_id, r.target_id)
  ) sub;

  return v_result;
end;
$$;
