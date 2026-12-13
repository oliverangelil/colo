-- Option 1: Structured Meetup Proposals (replaces free-form 3-way chat)

create table public.meetup_proposals (
  id uuid primary key default gen_random_uuid(),
  intro_request_id uuid not null references public.intro_requests (id) on delete cascade,
  proposer_id uuid not null references public.profiles (id) on delete cascade,
  proposed_at text not null check (length(trim(proposed_at)) > 0),
  location_name text not null check (length(trim(location_name)) > 0),
  recognition_cue text not null default '',
  status text not null default 'proposed'
    check (status in ('proposed', 'accepted', 'superseded', 'declined')),
  created_at timestamptz not null default now()
);

create index meetup_proposals_intro_idx on public.meetup_proposals (intro_request_id, created_at desc);

alter table public.meetup_proposals enable row level security;

create policy "Participants can view meetup proposals"
  on public.meetup_proposals for select
  using (
    exists (
      select 1 from public.intro_requests r
      where r.id = intro_request_id
        and auth.uid() in (r.requester_id, r.mediator_id, r.target_id)
    )
  );

grant select on public.meetup_proposals to authenticated;

-- RPC: Propose (or counter-propose) a meetup time & place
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
    raise exception 'Accepted intro not found or you are not a participant';
  end if;

  -- Mark any existing open proposal as superseded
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

  return v_proposal_id;
end;
$$;

-- RPC: Accept or decline a meetup proposal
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

  select * into v_prop
  from public.meetup_proposals
  where id = p_proposal_id
    and status = 'proposed'
  for update;

  if not found then
    raise exception 'Proposal not found or already handled';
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

  return v_next;
end;
$$;

-- RPC: Viewer-aware list of accepted intros + their meetup proposals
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

grant execute on function public.propose_meetup(uuid, text, text, text) to authenticated;
grant execute on function public.respond_meetup_proposal(uuid, boolean) to authenticated;
grant execute on function public.get_my_meetups() to authenticated;
