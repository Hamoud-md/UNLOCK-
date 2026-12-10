-- UNLOCK — database-level invariants, whatever the write path (save_workspace RPC or direct table writes
-- allowed by RLS), and atomic workspace creation.
--
-- Design choice: keep SECURITY INVOKER everywhere (RLS stays the only access gate) and enforce the
-- invariants with constraints and triggers instead of revoking table privileges behind a SECURITY
-- DEFINER RPC. Deferred constraint triggers check the final state of each transaction, so the RPC's
-- delete-and-reinsert stays possible while any committed state is guaranteed valid.
-- Model limits mirror LIMITS in src/domain/types.ts.

-- --------------------------------------------------------- expression size --

create or replace function public.unlock_expr_nodes(e jsonb, depth integer default 1)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  n integer := 1;
  child jsonb;
begin
  if depth > 8 then
    return 1000; -- far beyond any valid expression; unlock_valid_expr rejects it anyway
  end if;
  if jsonb_typeof(e) = 'object' and jsonb_typeof(e->'children') = 'array' then
    for child in select value from jsonb_array_elements(e->'children') loop
      n := n + public.unlock_expr_nodes(child, depth + 1);
    end loop;
  end if;
  return n;
end;
$$;

alter table public.requirements
  add constraint requirements_expression_size check (public.unlock_expr_nodes(expression) <= 32);

-- ------------------------------------------- evidence attachment and drafts --

-- Evidence supporting a requirement must belong to that requirement's opportunity.
alter table public.requirements
  add constraint requirements_workspace_opportunity_id_key unique (workspace_id, opportunity_id, id);
alter table public.evidence drop constraint evidence_workspace_id_requirement_id_fkey;
alter table public.evidence
  add constraint evidence_requirement_same_opportunity_fkey
  foreign key (workspace_id, opportunity_id, requirement_id)
  references public.requirements (workspace_id, opportunity_id, id)
  on delete set null (requirement_id);

-- A source still being entered has no URL; it is a draft and can never be validated or disputed.
alter table public.evidence alter column source_url drop not null;
alter table public.evidence
  add constraint evidence_unsourced_is_unverified check (source_url is not null or status = 'unverified');

-- ------------------------------------------------ server-managed revisions --

-- Transaction that last wrote the workspace (or its content): one revision per writing transaction.
alter table public.workspaces add column write_xact xid8 not null default '0'::xid8;

create or replace function public.unlock_workspace_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.revision := 1;
    new.write_xact := pg_current_xact_id();
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;
  if new.id <> old.id or new.owner_id <> old.owner_id then
    raise exception 'IMMUTABLE_COLUMN' using errcode = 'P0001';
  end if;
  -- The revision is never taken from the client: +1 on the first write of a transaction, unchanged after.
  new.revision := case when old.write_xact = pg_current_xact_id() then old.revision else old.revision + 1 end;
  new.write_xact := pg_current_xact_id();
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end;
$$;

create trigger workspaces_revision
  before insert or update on public.workspaces
  for each row execute function public.unlock_workspace_revision();

-- Any write to workspace content bumps the workspace revision (once per transaction), so optimistic
-- concurrency also sees direct writes; content rows can never move to another workspace.
create or replace function public.unlock_touch_workspace()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  ws uuid := case when tg_op = 'DELETE' then old.workspace_id else new.workspace_id end;
begin
  if tg_op = 'UPDATE' and new.workspace_id <> old.workspace_id then
    raise exception 'IMMUTABLE_COLUMN' using errcode = 'P0001';
  end if;
  update public.workspaces set updated_at = now() where id = ws and write_xact <> pg_current_xact_id();
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['opportunities', 'actions', 'requirements', 'dependencies', 'evidence'] loop
    execute format('create trigger %1$s_touch_workspace after insert or update or delete on public.%1$I for each row execute function public.unlock_touch_workspace()', t);
  end loop;
end;
$$;

-- ------------------------------------------ structural invariants (deferred) --

-- Checked at commit on the final state: re-reads the current row, so rows inserted then removed in the
-- same transaction (save_workspace deletes and reinserts) are judged by what is actually committed.
create or replace function public.unlock_enforce_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  ws uuid := case when tg_op = 'DELETE' then old.workspace_id else new.workspace_id end;
  expr jsonb;
  opp uuid;
  n_all integer;
  n_available integer;
begin
  if tg_table_name = 'actions' then
    if tg_op in ('UPDATE', 'DELETE')
       and not exists (select 1 from public.actions a where a.workspace_id = ws and a.id = old.id)
       and exists (
         select 1 from public.requirements r
         where r.workspace_id = ws
           and jsonb_path_exists(r.expression, 'strict $.**.actionId ? (@ == $id)', jsonb_build_object('id', old.id::text))
       ) then
      raise exception 'INVALID_REQUIREMENT_REFERENCE' using errcode = 'P0001';
    end if;
    if tg_op in ('INSERT', 'UPDATE') then
      select count(*), count(*) filter (where a.state = 'available') into n_all, n_available
      from public.actions a where a.workspace_id = ws;
      if n_all > 40 or n_available > 12 then
        raise exception 'LIMIT_EXCEEDED' using errcode = 'P0001', detail = format('%s actions, %s pending', n_all, n_available);
      end if;
    end if;

  elsif tg_table_name = 'opportunities' then
    if (select count(*) from public.opportunities o where o.workspace_id = ws) > 24 then
      raise exception 'LIMIT_EXCEEDED' using errcode = 'P0001', detail = 'more than 24 opportunities';
    end if;

  elsif tg_table_name = 'requirements' then
    select r.expression, r.opportunity_id into expr, opp from public.requirements r where r.workspace_id = ws and r.id = new.id;
    if not found then
      return null;
    end if;
    if exists (
      select 1 from jsonb_path_query(expr, 'strict $.**.actionId') as leaf(v)
      where not exists (select 1 from public.actions a where a.workspace_id = ws and a.id::text = leaf.v #>> '{}')
    ) then
      raise exception 'INVALID_REQUIREMENT_REFERENCE' using errcode = 'P0001';
    end if;
    if (select count(*) from public.requirements r where r.workspace_id = ws and r.opportunity_id = opp) > 12 then
      raise exception 'LIMIT_EXCEEDED' using errcode = 'P0001', detail = 'more than 12 requirements for one opportunity';
    end if;

  elsif tg_table_name = 'dependencies' then
    if exists (
      with recursive walk (node, depth) as (
        select d.prerequisite_id, 1 from public.dependencies d
        where d.workspace_id = ws and d.action_id = new.action_id and d.prerequisite_id = new.prerequisite_id
        union
        select d.prerequisite_id, w.depth + 1
        from walk w
        join public.dependencies d on d.workspace_id = ws and d.action_id = w.node
        where w.depth < 64
      )
      select 1 from walk where node = new.action_id
    ) then
      raise exception 'DEPENDENCY_CYCLE' using errcode = 'P0001';
    end if;
  end if;
  return null;
end;
$$;

create constraint trigger actions_invariants
  after insert or update or delete on public.actions
  deferrable initially deferred for each row execute function public.unlock_enforce_invariants();
create constraint trigger opportunities_invariants
  after insert or update on public.opportunities
  deferrable initially deferred for each row execute function public.unlock_enforce_invariants();
create constraint trigger requirements_invariants
  after insert or update on public.requirements
  deferrable initially deferred for each row execute function public.unlock_enforce_invariants();
create constraint trigger dependencies_invariants
  after insert or update on public.dependencies
  deferrable initially deferred for each row execute function public.unlock_enforce_invariants();

-- ------------------------------------------------------------ atomic RPCs --

-- Same contract as before; returns the revision actually stored (the trigger owns the revision).
create or replace function public.save_workspace(p_workspace_id uuid, p_expected_revision integer, p_payload jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_revision integer;
  stored_revision integer;
  ws jsonb := p_payload->'workspace';
begin
  select revision into current_revision from public.workspaces where id = p_workspace_id for update;
  if not found then
    raise exception 'WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if current_revision <> p_expected_revision then
    raise exception 'REVISION_CONFLICT' using errcode = 'P0001', detail = format('expected %s, current %s', p_expected_revision, current_revision);
  end if;

  update public.workspaces set
    name = ws->>'name',
    budget_mru = (ws->>'budgetMru')::integer,
    horizon_days = (ws->>'horizonDays')::integer,
    policy = ws->>'policy',
    at_risk_threshold_days = (ws->>'atRiskThresholdDays')::integer
  where id = p_workspace_id
  returning revision into stored_revision;

  delete from public.dependencies where workspace_id = p_workspace_id;
  delete from public.evidence where workspace_id = p_workspace_id;
  delete from public.requirements where workspace_id = p_workspace_id;
  delete from public.opportunities where workspace_id = p_workspace_id;
  delete from public.actions where workspace_id = p_workspace_id;

  insert into public.actions (id, workspace_id, title, cost_mru, duration_days, state, document_identity, completed_at, position)
  select (a->>'id')::uuid, p_workspace_id, a->>'title', (a->>'costMru')::integer, (a->>'durationDays')::integer, a->>'state',
         nullif(a->'documentIdentity', 'null'::jsonb), (a->>'completedAt')::timestamptz, ord::integer
  from jsonb_array_elements(coalesce(p_payload->'actions', '[]'::jsonb)) with ordinality as x(a, ord);

  insert into public.opportunities (id, workspace_id, title, deadline_day, weight, eligibility, requirements_confirmed, source_url, position)
  select (o->>'id')::uuid, p_workspace_id, o->>'title', (o->>'deadlineDay')::integer, (o->>'weight')::integer, o->>'eligibility',
         (o->>'requirementsConfirmed')::boolean, o->>'sourceUrl', ord::integer
  from jsonb_array_elements(coalesce(p_payload->'opportunities', '[]'::jsonb)) with ordinality as x(o, ord);

  insert into public.requirements (id, workspace_id, opportunity_id, label, expression, verification_status, position)
  select (r->>'id')::uuid, p_workspace_id, (r->>'opportunityId')::uuid, r->>'label', r->'expression', r->>'status', ord::integer
  from jsonb_array_elements(coalesce(p_payload->'requirements', '[]'::jsonb)) with ordinality as x(r, ord);

  insert into public.dependencies (workspace_id, action_id, prerequisite_id)
  select p_workspace_id, (d->>'actionId')::uuid, (d->>'prerequisiteId')::uuid
  from jsonb_array_elements(coalesce(p_payload->'dependencies', '[]'::jsonb)) as x(d);

  insert into public.evidence (id, workspace_id, opportunity_id, requirement_id, source_url, locator, excerpt, checked_at, status)
  select (e->>'id')::uuid, p_workspace_id, (e->>'opportunityId')::uuid, (e->>'requirementId')::uuid, e->>'sourceUrl',
         e->>'locator', e->>'excerpt', (e->>'checkedAt')::date, e->>'status'
  from jsonb_array_elements(coalesce(p_payload->'evidence', '[]'::jsonb)) as x(e);

  -- Immediate, explicit errors for the common cases (the deferred triggers re-check at commit).
  if exists (
    select 1
    from public.requirements r
    cross join lateral jsonb_path_query(r.expression, 'strict $.**.actionId') as leaf(v)
    where r.workspace_id = p_workspace_id
      and not exists (
        select 1 from public.actions a where a.workspace_id = p_workspace_id and a.id::text = leaf.v #>> '{}'
      )
  ) then
    raise exception 'INVALID_REQUIREMENT_REFERENCE' using errcode = 'P0001';
  end if;

  if exists (
    with recursive walk (origin, node, depth) as (
      select action_id, prerequisite_id, 1 from public.dependencies where workspace_id = p_workspace_id
      union all
      select w.origin, d.prerequisite_id, w.depth + 1
      from walk w
      join public.dependencies d on d.workspace_id = p_workspace_id and d.action_id = w.node
      where w.depth < 64 and w.node <> w.origin
    )
    select 1 from walk where node = origin
  ) then
    raise exception 'DEPENDENCY_CYCLE' using errcode = 'P0001';
  end if;

  return stored_revision;
end;
$$;

-- Creates a workspace and its whole content in one transaction: on any error nothing remains.
create or replace function public.create_workspace(p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  new_id uuid;
begin
  insert into public.workspaces (name) values (p_payload->'workspace'->>'name') returning id into new_id;
  perform public.save_workspace(new_id, 1, p_payload);
  return new_id;
end;
$$;

revoke all on function public.save_workspace(uuid, integer, jsonb) from public, anon;
grant execute on function public.save_workspace(uuid, integer, jsonb) to authenticated;
revoke all on function public.create_workspace(jsonb) from public, anon;
grant execute on function public.create_workspace(jsonb) to authenticated;
