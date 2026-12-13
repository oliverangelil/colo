-- When a 1st-degree connection is removed, expire prior intro requests &
-- supersede prior meetup proposals between that pair so reconnecting starts fresh.
-- Also allow rescheduling a confirmed meetup via propose_meetup().

create or replace function public.handle_connection_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.meetup_proposals mp
  set status = 'superseded'
  from public.intro_requests r
  where mp.intro_request_id = r.id
    and least(r.requester_id, r.target_id) = old.user_a
    and greatest(r.requester_id, r.target_id) = old.user_b
    and mp.status in ('proposed', 'accepted');

  update public.intro_requests r
  set status = 'expired'
  where least(r.requester_id, r.target_id) = old.user_a
    and greatest(r.requester_id, r.target_id) = old.user_b
    and r.status in ('pending_mediator', 'pending_target', 'accepted');

  return old;
end;
$$;

drop trigger if exists on_connection_deleted on public.connections;
create trigger on_connection_deleted
  after delete on public.connections
  for each row execute function public.handle_connection_deleted();

-- Allow propose_meetup() to supersede a previously accepted proposal when rescheduling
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
    and status in ('proposed', 'accepted');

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
