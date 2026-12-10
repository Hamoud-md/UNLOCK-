-- UNLOCK — schema, integrity constraints, Row Level Security and atomic save RPC.
-- Every object belongs to a workspace; composite foreign keys forbid cross-workspace links.
-- Requires Supabase Auth (auth.users, auth.uid()).

-- ------------------------------------------------------------------ helpers --

-- Structural validation of a requirement expression (all / any / leaf), depth ≤ 4, ≤ 16 children.
create or replace function public.unlock_valid_expr(e jsonb, depth integer default 1)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  child jsonb;
begin
  if depth > 4 or e is null or jsonb_typeof(e) <> 'object' then
    return false;
  end if;
  if e->>'kind' = 'leaf' then
    return jsonb_typeof(e->'actionId') = 'string'
       and length(e->>'actionId') between 1 and 64
       and (select count(*) from jsonb_object_keys(e)) = 2;
  elsif e->>'kind' in ('all', 'any') then
    if jsonb_typeof(e->'children') <> 'array'
       or jsonb_array_length(e->'children') not between 1 and 16
       or (select count(*) from jsonb_object_keys(e)) <> 2 then
      return false;
    end if;
    for child in select value from jsonb_array_elements(e->'children') loop
      if not public.unlock_valid_expr(child, depth + 1) then
        return false;
      end if;
    end loop;
    return true;
  end if;
  return false;
end;
$$;

-- ------------------------------------------------------------------- tables --

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  budget_mru integer not null default 0 check (budget_mru between 0 and 10000000),
  horizon_days integer not null default 30 check (horizon_days between 0 and 3650),
  policy text not null default 'COUNT' check (policy in ('COUNT', 'VALUE')),
  at_risk_threshold_days integer not null default 1 check (at_risk_threshold_days between 0 and 365),
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workspaces_owner_idx on public.workspaces (owner_id);

create table public.opportunities (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  deadline_day integer not null check (deadline_day between -3650 and 3650),
  weight integer not null default 1 check (weight between 1 and 100),
  eligibility text not null default 'unknown' check (eligibility in ('eligible', 'ineligible', 'unknown')),
  requirements_confirmed boolean not null default false,
  source_url text check (source_url is null or (source_url ~ '^https?://\S+$' and char_length(source_url) <= 2048)),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (id),
  unique (workspace_id, id)
);
create index opportunities_workspace_idx on public.opportunities (workspace_id);

create table public.actions (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  cost_mru integer not null check (cost_mru between 0 and 10000000),
  duration_days integer not null check (duration_days between 0 and 3650),
  state text not null default 'available' check (state in ('available', 'completed', 'unavailable')),
  document_identity jsonb check (document_identity is null or jsonb_typeof(document_identity) = 'object'),
  completed_at timestamptz,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (id),
  unique (workspace_id, id),
  check (state = 'completed' or completed_at is null)
);
create index actions_workspace_idx on public.actions (workspace_id);

create table public.requirements (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  opportunity_id uuid not null,
  label text not null check (char_length(label) between 1 and 160),
  expression jsonb not null check (public.unlock_valid_expr(expression)),
  verification_status text not null default 'draft' check (verification_status in ('confirmed', 'draft')),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (id),
  unique (workspace_id, id),
  foreign key (workspace_id, opportunity_id) references public.opportunities (workspace_id, id) on delete cascade
);
create index requirements_workspace_idx on public.requirements (workspace_id);
create index requirements_opportunity_idx on public.requirements (workspace_id, opportunity_id);

create table public.dependencies (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  action_id uuid not null,
  prerequisite_id uuid not null,
  primary key (workspace_id, action_id, prerequisite_id),
  check (action_id <> prerequisite_id),
  foreign key (workspace_id, action_id) references public.actions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, prerequisite_id) references public.actions (workspace_id, id) on delete cascade
);
create index dependencies_prereq_idx on public.dependencies (workspace_id, prerequisite_id);

create table public.evidence (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  opportunity_id uuid not null,
  requirement_id uuid,
  source_url text not null check (source_url ~ '^https?://\S+$' and char_length(source_url) <= 2048),
  locator text not null default '' check (char_length(locator) <= 160),
  excerpt text not null default '' check (char_length(excerpt) <= 500),
  checked_at date not null,
  status text not null default 'unverified' check (status in ('validated', 'unverified', 'disputed')),
  created_at timestamptz not null default now(),
  primary key (id),
  unique (workspace_id, id),
  foreign key (workspace_id, opportunity_id) references public.opportunities (workspace_id, id) on delete cascade,
  foreign key (workspace_id, requirement_id) references public.requirements (workspace_id, id) on delete set null (requirement_id)
);
create index evidence_workspace_idx on public.evidence (workspace_id);
create index evidence_opportunity_idx on public.evidence (workspace_id, opportunity_id);
create index evidence_requirement_idx on public.evidence (workspace_id, requirement_id);

-- Immutable calculation history. Results computed in the browser are labelled as client simulations.
create table public.optimization_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  input_revision integer not null check (input_revision >= 1),
  input_snapshot jsonb not null,
  input_hash text not null check (input_hash ~ '^[0-9a-f]{16}$'),
  engine_version text not null check (char_length(engine_version) between 1 and 64),
  policy text not null check (policy in ('COUNT', 'VALUE')),
  result jsonb not null,
  result_hash text not null check (result_hash ~ '^[0-9a-f]{16}$'),
  computed_by text not null default 'client_simulation' check (computed_by = 'client_simulation'),
  created_at timestamptz not null default now()
);
create index optimization_runs_workspace_idx on public.optimization_runs (workspace_id, created_at desc);

-- ------------------------------------------------------- row level security --

alter table public.workspaces enable row level security;
alter table public.opportunities enable row level security;
alter table public.actions enable row level security;
alter table public.requirements enable row level security;
alter table public.dependencies enable row level security;
alter table public.evidence enable row level security;
alter table public.optimization_runs enable row level security;

create policy workspaces_select on public.workspaces for select to authenticated
  using (owner_id = (select auth.uid()));
create policy workspaces_insert on public.workspaces for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy workspaces_update on public.workspaces for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy workspaces_delete on public.workspaces for delete to authenticated
  using (owner_id = (select auth.uid()));

-- Child tables: the parent workspace must belong to the caller.
do $$
declare
  t text;
begin
  foreach t in array array['opportunities', 'actions', 'requirements', 'dependencies', 'evidence'] loop
    execute format(
      'create policy %1$s_select on public.%1$I for select to authenticated using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())))', t);
    execute format(
      'create policy %1$s_insert on public.%1$I for insert to authenticated with check (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())))', t);
    execute format(
      'create policy %1$s_update on public.%1$I for update to authenticated using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid()))) with check (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())))', t);
    execute format(
      'create policy %1$s_delete on public.%1$I for delete to authenticated using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())))', t);
  end loop;
end;
$$;

-- Runs are append-only: select, insert and delete — no update policy.
create policy optimization_runs_select on public.optimization_runs for select to authenticated
  using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())));
create policy optimization_runs_insert on public.optimization_runs for insert to authenticated
  with check (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())));
create policy optimization_runs_delete on public.optimization_runs for delete to authenticated
  using (exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = (select auth.uid())));

-- ------------------------------------------------------- minimum privileges --

revoke all on public.workspaces, public.opportunities, public.actions, public.requirements,
  public.dependencies, public.evidence, public.optimization_runs from anon, authenticated, public;
grant select, insert, update, delete on public.workspaces, public.opportunities, public.actions,
  public.requirements, public.dependencies, public.evidence to authenticated;
grant select, insert, delete on public.optimization_runs to authenticated;

-- ------------------------------------------------------------ atomic save --
-- Replaces the content of one workspace in a single transaction, with optimistic concurrency:
-- the caller passes the revision it edited; a mismatch raises REVISION_CONFLICT and nothing changes.
-- SECURITY INVOKER: every statement runs under the caller's RLS policies.

create or replace function public.save_workspace(p_workspace_id uuid, p_expected_revision integer, p_payload jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_revision integer;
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
    at_risk_threshold_days = (ws->>'atRiskThresholdDays')::integer,
    revision = current_revision + 1,
    updated_at = now()
  where id = p_workspace_id;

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

  -- Every leaf of every requirement must reference an action of this workspace.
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

  -- Refuse dependency cycles.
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

  return current_revision + 1;
end;
$$;

revoke all on function public.save_workspace(uuid, integer, jsonb) from public, anon;
grant execute on function public.save_workspace(uuid, integer, jsonb) to authenticated;
