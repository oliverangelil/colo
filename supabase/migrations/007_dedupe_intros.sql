-- Prevent duplicate intro requests for the same pair, block meetup proposals
-- after two users have already connected in person, and deduplicate get_my_meetups().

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

  -- Prevent duplicate active intro requests for the same pair
  if exists (
    select 1 from public.intro_requests r
    where r.status in ('pending_mediator', 'pending_target', 'accepted')
      and least(r.requester_id, r.target_id) = least(v_uid, p_target_id)
      and greatest(r.requester_id, r.target_id) = greatest(v_uid, p_target_id)
  ) then
    raise exception 'An active introduction with this person already exists';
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

  if public.are_connected(v_req.requester_id, v_req.target_id) then
    raise exception 'You have already met this person in person';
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
    select distinct on (least(r.requester_id, r.target_id), greatest(r.requester_id, r.target_id))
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
    order by
      least(r.requester_id, r.target_id),
      greatest(r.requester_id, r.target_id),
      exists (
        select 1 from public.meetup_proposals mp
        where mp.intro_request_id = r.id and mp.status = 'accepted'
      ) desc,
      r.updated_at desc
  ) sub;

  return v_result;
end;
$$;
