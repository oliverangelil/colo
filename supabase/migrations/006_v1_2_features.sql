-- v1.2 Features:
-- #2 Subgraph Merge Detection & Activity Logging
-- #4 Auto-Expiring Intros & Meetup Proposals (14-day TTL)
-- #5 Push Notification Token Storage & Outbox

-- ============================================================================
-- 1. COMPONENT HELPER FOR SUBGRAPH MERGE DETECTION (#2)
-- ============================================================================
alter table public.connections
  add column if not exists merged_subgraph_from int,
  add column if not exists merged_subgraph_to int;

create or replace function public.get_component_members(p_user_id uuid)
returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_visited uuid[] := array[p_user_id];
  v_queue uuid[] := array[p_user_id];
  v_curr uuid;
  v_neighbors uuid[];
  v_n uuid;
begin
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

  return v_visited;
end;
$$;

-- ============================================================================
-- 2. AUTO-EXPIRING INTROS & MEETUP PROPOSALS (#4)
-- ============================================================================
alter type public.intro_status add value if not exists 'expired';

alter table public.intro_requests
  add column if not exists expires_at timestamptz not null default (now() + interval '14 days');

alter table public.meetup_proposals
  add column if not exists expires_at timestamptz not null default (now() + interval '14 days');

alter table public.meetup_proposals
  drop constraint if exists meetup_proposals_status_check;

alter table public.meetup_proposals
  add constraint meetup_proposals_status_check
  check (status in ('proposed', 'accepted', 'superseded', 'declined', 'expired'));

create or replace function public.expire_stale_intros()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.intro_requests
  set status = 'expired'
  where status in ('pending_mediator', 'pending_target')
    and expires_at < now();

  update public.meetup_proposals
  set status = 'expired'
  where status = 'proposed'
    and expires_at < now();
end;
$$;

grant execute on function public.expire_stale_intros() to authenticated;

-- ============================================================================
-- 3. PUSH NOTIFICATION TOKENS & OUTBOX (#5)
-- ============================================================================
create table if not exists public.push_tokens (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  expo_push_token text not null,
  updated_at timestamptz not null default now()
);

alter table public.push_tokens enable row level security;

drop policy if exists "Users manage own push token" on public.push_tokens;
create policy "Users manage own push token"
  on public.push_tokens for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update, delete on public.push_tokens to authenticated;

create table if not exists public.notifications_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  body text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists notifications_outbox_unsent_idx
  on public.notifications_outbox (recipient_id, created_at)
  where sent_at is null;

alter table public.notifications_outbox enable row level security;
-- Managed server-side via SECURITY DEFINER RPCs & Edge Function / Webhook.

create or replace function public.upsert_push_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  insert into public.push_tokens (user_id, expo_push_token, updated_at)
  values (v_uid, trim(p_token), now())
  on conflict (user_id) do update
    set expo_push_token = excluded.expo_push_token,
        updated_at = now();

  return true;
end;
$$;

grant execute on function public.upsert_push_token(text) to authenticated;

-- ============================================================================
-- 4. UPDATE HANDSHAKE RPC WITH SUBGRAPH MERGE DETECTION (#2)
-- ============================================================================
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
  v_my_comp uuid[];
  v_peer_comp uuid[];
  v_merged boolean := false;
  v_size_before int := 1;
  v_size_after int := 1;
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

  -- Check if this connection bridges two separate subgraphs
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
    merged_subgraph_from,
    merged_subgraph_to
  )
  values (
    v_a,
    v_b,
    trim(coalesce(p_met_location, '')),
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
    'met_location', trim(coalesce(p_met_location, '')),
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

-- ============================================================================
-- 5. UPDATE ACTIVITY LOG TO INCLUDE SUBGRAPH MERGE MILESTONES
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
  v_visited uuid[];
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  v_visited := public.get_component_members(v_uid);

  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
  into v_result
  from (
    select
      c.created_at,
      jsonb_build_object(
        'id', c.id,
        'created_at', c.created_at,
        'met_location', c.met_location,
        'merged_subgraph_from', c.merged_subgraph_from,
        'merged_subgraph_to', c.merged_subgraph_to,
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

-- ============================================================================
-- 6. QUEUE NOTIFICATIONS + ENFORCE EXPIRATION IN INTRO & MEETUP RPCs
-- ============================================================================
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
  v_requester_name text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  perform public.expire_stale_intros();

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

  select full_name into v_requester_name from public.profiles where id = v_uid;

  insert into public.notifications_outbox (recipient_id, title, body, data)
  values (
    p_mediator_id,
    'New Intro Request',
    coalesce(nullif(v_requester_name, ''), 'A connection') || ' asked you for an introduction.',
    jsonb_build_object('type', 'intro_request', 'intro_request_id', v_request_id)
  );

  return v_request_id;
end;
$$;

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
  v_req public.intro_requests%rowtype;
  v_next_status public.intro_status;
  v_mediator_name text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  perform public.expire_stale_intros();

  v_next_status := case when p_approve then 'pending_target' else 'declined' end;

  update public.intro_requests
  set status = v_next_status,
      mediator_note = coalesce(p_mediator_note, ''),
      expires_at = now() + interval '14 days'
  where id = p_request_id
    and mediator_id = v_uid
    and status = 'pending_mediator'
  returning * into v_req;

  if not found then
    raise exception 'Intro request not found, expired, or already handled';
  end if;

  if p_approve then
    select full_name into v_mediator_name from public.profiles where id = v_uid;
    insert into public.notifications_outbox (recipient_id, title, body, data)
    values (
      v_req.target_id,
      'Incoming Introduction',
      coalesce(nullif(v_mediator_name, ''), 'Your connection') || ' wants to introduce you to someone in their network.',
      jsonb_build_object('type', 'intro_forwarded', 'intro_request_id', v_req.id)
    );
  end if;

  return v_next_status;
end;
$$;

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
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  perform public.expire_stale_intros();

  select * into v_req
  from public.intro_requests
  where id = p_request_id
    and target_id = v_uid
    and status = 'pending_target'
  for update;

  if not found then
    raise exception 'Intro request not found, expired, or already handled';
  end if;

  if not p_approve then
    update public.intro_requests set status = 'declined' where id = p_request_id;
    return jsonb_build_object('status', 'declined');
  end if;

  update public.intro_requests set status = 'accepted' where id = p_request_id;

  insert into public.notifications_outbox (recipient_id, title, body, data)
  values (
    v_req.requester_id,
    'Intro Accepted!',
    'Your introduction was accepted — propose a time and place to meet.',
    jsonb_build_object('type', 'intro_accepted', 'intro_request_id', v_req.id)
  );

  return jsonb_build_object('status', 'accepted', 'intro_request_id', v_req.id);
end;
$$;

create or replace function public.propose_meetup(
  p_intro_request_id uuid,
  p_proposed_at text,
  p_location_name text,
  p_recognition_cue text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.intro_requests%rowtype;
  v_proposal_id uuid;
  v_other_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  perform public.expire_stale_intros();

  select * into v_req
  from public.intro_requests
  where id = p_intro_request_id
    and status = 'accepted'
    and v_uid in (requester_id, target_id);

  if not found then
    raise exception 'Accepted intro not found or you are not a participant';
  end if;

  update public.meetup_proposals
  set status = 'superseded'
  where intro_request_id = p_intro_request_id
    and status = 'proposed';

  insert into public.meetup_proposals (
    intro_request_id,
    proposer_id,
    proposed_at,
    location_name,
    recognition_cue
  )
  values (
    p_intro_request_id,
    v_uid,
    trim(p_proposed_at),
    trim(p_location_name),
    trim(coalesce(p_recognition_cue, ''))
  )
  returning id into v_proposal_id;

  v_other_id := case when v_uid = v_req.requester_id then v_req.target_id else v_req.requester_id end;

  insert into public.notifications_outbox (recipient_id, title, body, data)
  values (
    v_other_id,
    'New Meetup Proposal',
    'Proposed: ' || trim(p_proposed_at) || ' at ' || trim(p_location_name),
    jsonb_build_object('type', 'meetup_proposed', 'intro_request_id', p_intro_request_id)
  );

  return v_proposal_id;
end;
$$;

create or replace function public.respond_meetup_proposal(
  p_proposal_id uuid,
  p_accept boolean
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prop public.meetup_proposals%rowtype;
  v_req public.intro_requests%rowtype;
  v_next text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  perform public.expire_stale_intros();

  select * into v_prop
  from public.meetup_proposals
  where id = p_proposal_id
    and status = 'proposed'
  for update;

  if not found then
    raise exception 'Proposal not found, expired, or already handled';
  end if;

  select * into v_req
  from public.intro_requests
  where id = v_prop.intro_request_id
    and status = 'accepted';

  if not found or not (v_uid in (v_req.requester_id, v_req.target_id)) then
    raise exception 'Not authorized to respond to this proposal';
  end if;

  if v_prop.proposer_id = v_uid then
    raise exception 'You cannot respond to your own proposal';
  end if;

  v_next := case when p_accept then 'accepted' else 'declined' end;

  update public.meetup_proposals
  set status = v_next
  where id = p_proposal_id;

  if p_accept then
    insert into public.notifications_outbox (recipient_id, title, body, data)
    values (
      v_prop.proposer_id,
      'Meetup Confirmed!',
      'Confirmed: ' || v_prop.proposed_at || ' at ' || v_prop.location_name,
      jsonb_build_object('type', 'meetup_accepted', 'intro_request_id', v_req.id)
    );
  end if;

  return v_next;
end;
$$;
