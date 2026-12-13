-- colo: Initial Postgres schema, RLS policies, and privacy-preserving RPCs
-- Run this in the Supabase SQL Editor (or via `supabase db push`).

-- Enable required extensions
create extension if not exists pgcrypto;

-- ============================================================================
-- 1. PROFILES
-- ============================================================================
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  avatar_url text,
  headline text not null default '',
  bio text not null default '',
  city text not null default '',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Auto-create profile when a new auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1))
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Auto-update updated_at
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 2. CONNECTIONS (strictly undirected 1st-degree in-person edges)
-- ============================================================================
create table public.connections (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles (id) on delete cascade,
  user_b uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint connections_canonical_order check (user_a < user_b),
  constraint connections_unique_pair unique (user_a, user_b)
);

create index connections_user_a_idx on public.connections (user_a);
create index connections_user_b_idx on public.connections (user_b);

alter table public.connections enable row level security;

-- Helper: check if two users are 1st-degree connections
create or replace function public.are_connected(u1 uuid, u2 uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.connections c
    where c.user_a = least(u1, u2)
      and c.user_b = greatest(u1, u2)
  );
$$;

-- Profiles RLS: users can only directly SELECT themselves or 1st-degree connections.
-- 2nd-degree obfuscated profiles & 3rd+ degree graph nodes are ONLY served via RPC.
create policy "Users can view own profile"
  on public.profiles for select
  using (auth.uid() = id);

create policy "Users can view 1st-degree connection profiles"
  on public.profiles for select
  using (public.are_connected(auth.uid(), id));

create policy "Users can update own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Connections RLS: view own edges & disconnect; INSERT only via handshake RPCs.
create policy "Users can view own connections"
  on public.connections for select
  using (auth.uid() = user_a or auth.uid() = user_b);

create policy "Users can delete own connections"
  on public.connections for delete
  using (auth.uid() = user_a or auth.uid() = user_b);

-- ============================================================================
-- 3. BLE EPHEMERAL TOKENS & CO-LOCATED HANDSHAKE
-- ============================================================================
create table public.ble_tokens (
  token text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index ble_tokens_user_idx on public.ble_tokens (user_id);

alter table public.ble_tokens enable row level security;
-- No direct client policies on ble_tokens; accessed strictly via RPCs.

create or replace function public.create_ble_token()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_token text;
  v_expires timestamptz := now() + interval '2 minutes';
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  -- Clean up expired tokens for this user
  delete from public.ble_tokens
  where user_id = v_uid and expires_at < now();

  v_token := encode(gen_random_bytes(16), 'hex');

  insert into public.ble_tokens (token, user_id, expires_at)
  values (v_token, v_uid, v_expires);

  return jsonb_build_object(
    'token', v_token,
    'expires_at', v_expires
  );
end;
$$;

create or replace function public.complete_ble_handshake(p_peer_token text)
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

  insert into public.connections (user_a, user_b)
  values (v_a, v_b)
  on conflict (user_a, user_b) do nothing
  returning id into v_conn_id;

  update public.ble_tokens
  set used_at = now()
  where token = p_peer_token;

  return jsonb_build_object(
    'connected_user_id', v_peer_id,
    'already_connected', v_conn_id is null
  );
end;
$$;

-- ============================================================================
-- 4. DOUBLE OPT-IN INTRO REQUESTS & 3-WAY GROUP CHATS
-- ============================================================================
create type public.intro_status as enum (
  'pending_mediator',
  'pending_target',
  'accepted',
  'declined'
);

create table public.intro_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  mediator_id uuid not null references public.profiles (id) on delete cascade,
  target_id uuid not null references public.profiles (id) on delete cascade,
  requester_note text not null default '',
  mediator_note text not null default '',
  status public.intro_status not null default 'pending_mediator',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint intro_distinct_users check (
    requester_id <> mediator_id
    and mediator_id <> target_id
    and requester_id <> target_id
  )
);

create index intro_requests_requester_idx on public.intro_requests (requester_id);
create index intro_requests_mediator_idx on public.intro_requests (mediator_id);
create index intro_requests_target_idx on public.intro_requests (target_id);

create trigger intro_requests_set_updated_at
  before update on public.intro_requests
  for each row execute function public.set_updated_at();

alter table public.intro_requests enable row level security;

create policy "Participants can view their intro requests"
  on public.intro_requests for select
  using (
    auth.uid() = requester_id
    or auth.uid() = mediator_id
    or (auth.uid() = target_id and status <> 'pending_mediator')
  );

create table public.intro_chats (
  id uuid primary key default gen_random_uuid(),
  intro_request_id uuid not null unique references public.intro_requests (id) on delete cascade,
  requester_id uuid not null references public.profiles (id) on delete cascade,
  mediator_id uuid not null references public.profiles (id) on delete cascade,
  target_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.intro_chats enable row level security;

create policy "Participants can view their 3-way intro chats"
  on public.intro_chats for select
  using (
    auth.uid() = requester_id
    or auth.uid() = mediator_id
    or auth.uid() = target_id
  );

create table public.intro_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.intro_chats (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now()
);

create index intro_messages_chat_created_idx on public.intro_messages (chat_id, created_at);

alter table public.intro_messages enable row level security;

create policy "Participants can read messages in their 3-way chats"
  on public.intro_messages for select
  using (
    exists (
      select 1 from public.intro_chats c
      where c.id = chat_id
        and (auth.uid() = c.requester_id or auth.uid() = c.mediator_id or auth.uid() = c.target_id)
    )
  );

create policy "Participants can send messages in their 3-way chats"
  on public.intro_messages for insert
  with check (
    auth.uid() = sender_id
    and exists (
      select 1 from public.intro_chats c
      where c.id = chat_id
        and (auth.uid() = c.requester_id or auth.uid() = c.mediator_id or auth.uid() = c.target_id)
    )
  );

-- RPC: Request an intro to a 2nd-degree connection via a mutual 1st-degree connection
create or replace function public.request_intro(
  p_mediator_id uuid,
  p_target_id uuid,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_request_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if not public.are_connected(v_uid, p_mediator_id) then
    raise exception 'Mediator must be a 1st-degree connection';
  end if;

  if not public.are_connected(p_mediator_id, p_target_id) then
    raise exception 'Target must be connected to the mediator';
  end if;

  if public.are_connected(v_uid, p_target_id) then
    raise exception 'You are already connected with this person';
  end if;

  insert into public.intro_requests (requester_id, mediator_id, target_id, requester_note)
  values (v_uid, p_mediator_id, p_target_id, coalesce(p_note, ''))
  returning id into v_request_id;

  return v_request_id;
end;
$$;

-- RPC: Mediator approves (forwards to target) or declines an intro request
create or replace function public.respond_intro_mediator(
  p_request_id uuid,
  p_approve boolean,
  p_mediator_note text default ''
)
returns public.intro_status
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_next_status public.intro_status;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  v_next_status := case when p_approve then 'pending_target' else 'declined' end;

  update public.intro_requests
  set status = v_next_status,
      mediator_note = coalesce(p_mediator_note, '')
  where id = p_request_id
    and mediator_id = v_uid
    and status = 'pending_mediator';

  if not found then
    raise exception 'Intro request not found or already handled';
  end if;

  return v_next_status;
end;
$$;

-- RPC: Target accepts (creates 3-way chat) or declines an intro request
create or replace function public.respond_intro_target(
  p_request_id uuid,
  p_approve boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.intro_requests%rowtype;
  v_chat_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_req
  from public.intro_requests
  where id = p_request_id
    and target_id = v_uid
    and status = 'pending_target'
  for update;

  if not found then
    raise exception 'Intro request not found or already handled';
  end if;

  if not p_approve then
    update public.intro_requests set status = 'declined' where id = p_request_id;
    return jsonb_build_object('status', 'declined', 'chat_id', null);
  end if;

  update public.intro_requests set status = 'accepted' where id = p_request_id;

  insert into public.intro_chats (intro_request_id, requester_id, mediator_id, target_id)
  values (v_req.id, v_req.requester_id, v_req.mediator_id, v_req.target_id)
  returning id into v_chat_id;

  return jsonb_build_object('status', 'accepted', 'chat_id', v_chat_id);
end;
$$;

-- ============================================================================
-- 5. VIEWER-AWARE 3-WAY CHAT DETAILS (obfuscation until A & C meet in person)
-- ============================================================================
create or replace function public.get_my_intro_chats()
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

  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  into v_result
  from (
    select
      c.created_at,
      jsonb_build_object(
        'id', c.id,
        'intro_request_id', c.intro_request_id,
        'created_at', c.created_at,
        'requester_id', c.requester_id,
        'mediator_id', c.mediator_id,
        'target_id', c.target_id,
        'ac_connected', public.are_connected(c.requester_id, c.target_id),
        'mediator_name', pm.full_name,
        'requester_display_name',
          case
            when v_uid = c.requester_id or v_uid = c.mediator_id or public.are_connected(c.requester_id, c.target_id)
              then pr.full_name
            else 'Connection of ' || pm.full_name
          end,
        'target_display_name',
          case
            when v_uid = c.target_id or v_uid = c.mediator_id or public.are_connected(c.requester_id, c.target_id)
              then pt.full_name
            else 'Connection of ' || pm.full_name
          end
      ) as row_data
    from public.intro_chats c
    join public.profiles pr on pr.id = c.requester_id
    join public.profiles pm on pm.id = c.mediator_id
    join public.profiles pt on pt.id = c.target_id
    where v_uid in (c.requester_id, c.mediator_id, c.target_id)
  ) sub;

  return v_result;
end;
$$;

-- ============================================================================
-- 6. FULL NETWORK GRAPH RPC (server-side degree calculation & obfuscation)
-- ============================================================================
create or replace function public.get_network_graph()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_nodes jsonb;
  v_edges jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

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
  -- Include disconnected components as anonymous degree 99 nodes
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
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', au.public_id,
        'degree', au.degree,
        'full_name', case when au.degree <= 1 then p.full_name else null end,
        'avatar_url', case when au.degree <= 1 then p.avatar_url else null end,
        'headline', case when au.degree <= 2 then p.headline else null end,
        'bio', case when au.degree <= 2 then p.bio else null end,
        'city', case when au.degree <= 2 then p.city else null end,
        'tags', case when au.degree <= 2 then to_jsonb(p.tags) else null end,
        'mutual_ids', case when au.degree = 2 then to_jsonb(coalesce(m.mutual_ids, '{}'::uuid[])) else null end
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
  left join mutuals m on m.second_degree_id = au.real_id;

  return jsonb_build_object(
    'nodes', v_nodes,
    'edges', v_edges
  );
end;
$$;

-- Enable Realtime for intro chats and intro requests
alter publication supabase_realtime add table public.intro_messages;
alter publication supabase_realtime add table public.intro_requests;
