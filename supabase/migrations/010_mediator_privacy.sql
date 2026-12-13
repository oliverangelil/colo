-- Hide exact meetup time, location, and recognition cue from the mediator (Bob).
-- Mediators only see high-level intro status (unscheduled / proposed / confirmed / connected).

drop policy if exists "Participants can view meetup proposals" on public.meetup_proposals;
create policy "Intro pair can view meetup proposals"
  on public.meetup_proposals for select
  using (
    exists (
      select 1 from public.intro_requests r
      where r.id = intro_request_id
        and auth.uid() in (r.requester_id, r.target_id)
    )
  );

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
        'appreciation_count', (
          select count(*)::int from public.intro_appreciations a
          where a.intro_request_id = r.id
        ),
        'meetup_stage',
          case
            when public.are_connected(r.requester_id, r.target_id) then 'connected'
            when exists (
              select 1 from public.meetup_proposals mp
              where mp.intro_request_id = r.id and mp.status = 'accepted'
            ) then 'confirmed'
            when exists (
              select 1 from public.meetup_proposals mp
              where mp.intro_request_id = r.id and mp.status = 'proposed'
            ) then 'proposed'
            else 'unscheduled'
          end,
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
        -- Proposals (time/location/cue) are ONLY returned to the two people meeting, never the mediator
        'proposals',
          case
            when v_uid in (r.requester_id, r.target_id) then coalesce((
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
            else '[]'::jsonb
          end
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
