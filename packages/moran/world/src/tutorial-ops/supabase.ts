/**
 * Real Supabase CLI provisioning, RLS + Storage policy setup, classroom demo account creation,
 * browser-safe config writing (`supabase-config.js`), and live DB/RLS auditing.
 * Secret keys (`sb_secret_`, `service_role`) stay strictly in memory during provisioning and are NEVER
 * written into `school-bio-atlas/` or returned to the client.
 */
import { randomBytes } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  TutorialSupabaseAuditRequest,
  TutorialSupabaseAuditResult,
  TutorialSupabaseOrg,
  TutorialSupabaseProject,
  TutorialSupabaseProvisionRequest,
  TutorialSupabaseProvisionResult,
  TutorialSupabaseTargets,
} from '../types.ts'
import { redactSecrets, runCli } from './cli.ts'
import { assertNotDesktopRepo } from './project.ts'

const SAFE_PROJECT_REF_RE = /^[a-z]{20}$/u
const SAFE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

/**
 * Idempotent PostgreSQL schema, private SECURITY DEFINER role helpers, strict table RLS policies,
 * private `atlas-photos` Storage bucket, and `storage.objects` policies for Our School Bio Atlas.
 */
export const ATLAS_SCHEMA_SQL = `-- Our School Bio Atlas (Supabase Schema + RLS + Private Storage)
create schema if not exists private;

create table if not exists public.atlas_classes (
  id uuid primary key default gen_random_uuid(),
  title text not null default '우리 학교 생물도감',
  inquiry_question text not null default '봄과 여름에 화단에서 만나는 생물은 어떻게 다를까?',
  created_at timestamptz not null default now()
);

create table if not exists public.atlas_members (
  class_id uuid not null references public.atlas_classes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('teacher', 'student')),
  team_number integer not null default 0 check (team_number between 0 and 20),
  created_at timestamptz not null default now(),
  primary key (class_id, user_id)
);

create table if not exists public.atlas_observations (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.atlas_classes(id) on delete cascade,
  created_by uuid not null default auth.uid(),
  species_name text not null check (char_length(trim(species_name)) between 1 and 80),
  category text not null check (category in ('곤충', '식물', '양서류', '새', '기타')),
  place text not null check (place in ('화단', '연못', '운동장')),
  season text not null check (season in ('봄', '여름', '가을', '겨울')),
  observed_on date not null default current_date,
  memo text not null check (char_length(trim(memo)) between 1 and 300),
  team_number integer not null check (team_number between 0 and 20),
  photo_path text not null check (char_length(trim(photo_path)) between 1 and 400),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid null,
  reviewed_at timestamptz null,
  created_at timestamptz not null default now()
);

create index if not exists atlas_observations_class_status_idx
  on public.atlas_observations (class_id, status, created_at desc);

create or replace function private.try_uuid(raw text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return raw::uuid;
exception when others then
  return null;
end;
$$;

create or replace function private.is_class_member(target_class uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.atlas_members m
    where m.class_id = target_class
      and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_class_teacher(target_class uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.atlas_members m
    where m.class_id = target_class
      and m.user_id = (select auth.uid())
      and m.role = 'teacher'
  );
$$;

create or replace function private.my_team_number(target_class uuid)
returns integer
language sql
security definer
stable
set search_path = ''
as $$
  select coalesce(
    (
      select m.team_number
      from public.atlas_members m
      where m.class_id = target_class
        and m.user_id = (select auth.uid())
      limit 1
    ),
    -1
  );
$$;

revoke all on function private.is_class_member(uuid) from public;
revoke all on function private.is_class_teacher(uuid) from public;
revoke all on function private.my_team_number(uuid) from public;
grant usage on schema private to authenticated;
grant execute on function private.is_class_member(uuid) to authenticated;
grant execute on function private.is_class_teacher(uuid) to authenticated;
grant execute on function private.my_team_number(uuid) to authenticated;
grant execute on function private.try_uuid(text) to authenticated;

alter table public.atlas_classes enable row level security;
alter table public.atlas_members enable row level security;
alter table public.atlas_observations enable row level security;

revoke all on table public.atlas_classes from anon, authenticated;
revoke all on table public.atlas_members from anon, authenticated;
revoke all on table public.atlas_observations from anon, authenticated;

grant select, update on table public.atlas_classes to authenticated;
grant select on table public.atlas_members to authenticated;
grant select, insert, update, delete on table public.atlas_observations to authenticated;

drop policy if exists "atlas_classes_select_member" on public.atlas_classes;
create policy "atlas_classes_select_member"
on public.atlas_classes
for select
to authenticated
using (private.is_class_member(id));

drop policy if exists "atlas_classes_update_teacher" on public.atlas_classes;
create policy "atlas_classes_update_teacher"
on public.atlas_classes
for update
to authenticated
using (private.is_class_teacher(id))
with check (private.is_class_teacher(id));

drop policy if exists "atlas_members_select_own_or_teacher" on public.atlas_members;
create policy "atlas_members_select_own_or_teacher"
on public.atlas_members
for select
to authenticated
using (user_id = (select auth.uid()) or private.is_class_teacher(class_id));

drop policy if exists "atlas_observations_select_policy" on public.atlas_observations;
create policy "atlas_observations_select_policy"
on public.atlas_observations
for select
to authenticated
using (
  private.is_class_teacher(class_id)
  or (
    private.is_class_member(class_id)
    and (status = 'approved' or created_by = (select auth.uid()))
  )
);

drop policy if exists "atlas_observations_insert_policy" on public.atlas_observations;
create policy "atlas_observations_insert_policy"
on public.atlas_observations
for insert
to authenticated
with check (
  created_by = (select auth.uid())
  and (
    private.is_class_teacher(class_id)
    or (
      private.is_class_member(class_id)
      and team_number = private.my_team_number(class_id)
      and status = 'pending'
      and reviewed_by is null
      and reviewed_at is null
    )
  )
);

drop policy if exists "atlas_observations_update_teacher_only" on public.atlas_observations;
create policy "atlas_observations_update_teacher_only"
on public.atlas_observations
for update
to authenticated
using (private.is_class_teacher(class_id))
with check (private.is_class_teacher(class_id));

drop policy if exists "atlas_observations_delete_teacher_only" on public.atlas_observations;
create policy "atlas_observations_delete_teacher_only"
on public.atlas_observations
for delete
to authenticated
using (private.is_class_teacher(class_id));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('atlas-photos', 'atlas-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "atlas_photos_insert_member" on storage.objects;
create policy "atlas_photos_insert_member"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'atlas-photos'
  and private.is_class_member(private.try_uuid((storage.foldername(name))[1]))
  and (storage.foldername(name))[2] = (select auth.uid())::text
);

drop policy if exists "atlas_photos_select_policy" on storage.objects;
create policy "atlas_photos_select_policy"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'atlas-photos'
  and (
    private.is_class_teacher(private.try_uuid((storage.foldername(name))[1]))
    or (
      private.is_class_member(private.try_uuid((storage.foldername(name))[1]))
      and (storage.foldername(name))[2] = (select auth.uid())::text
    )
    or exists (
      select 1
      from public.atlas_observations o
      where o.photo_path = name
        and o.status = 'approved'
        and private.is_class_member(o.class_id)
        and private.try_uuid((storage.foldername(name))[1]) = o.class_id
    )
  )
);

drop policy if exists "atlas_photos_manage_teacher_only" on storage.objects;
create policy "atlas_photos_manage_teacher_only"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'atlas-photos'
  and private.is_class_teacher(private.try_uuid((storage.foldername(name))[1]))
);

drop policy if exists "atlas_photos_delete_teacher_only" on storage.objects;
create policy "atlas_photos_delete_teacher_only"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'atlas-photos'
  and private.is_class_teacher(private.try_uuid((storage.foldername(name))[1]))
);
`

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK)
    return true
  } catch {
    // Missing config.toml indicates `supabase init` has not been run in this project folder yet.
    return false
  }
}

async function ensureLinkedProjectRef(supabaseDir: string, projectRef: string): Promise<void> {
  const tempDir = join(supabaseDir, '.temp')
  const refPath = join(tempDir, 'project-ref')
  const current = await readFile(refPath, 'utf8').catch(() => '')
  if (current.trim() === projectRef) return
  await mkdir(tempDir, { recursive: true })
  await writeFile(refPath, `${projectRef}\n`, 'utf8')
}

function parseJsonPayload(stdout: string): unknown {
  const trimmed = stdout.trim()
  if (trimmed === '') return null
  const start = trimmed.search(/[\[{]/u)
  if (start < 0) return null
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(start))
    return parsed
  } catch {
    // Ignore trailing non-JSON CLI update notices when parsing fails.
    return null
  }
}

function parseJsonArray(stdout: string): Record<string, unknown>[] {
  const parsed = parseJsonPayload(stdout)
  return Array.isArray(parsed) ? parsed.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null) : []
}

function parseQueryRows(stdout: string): Record<string, unknown>[] {
  const parsed = parseJsonPayload(stdout)
  if (Array.isArray(parsed)) return parsed.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
  if (typeof parsed === 'object' && parsed !== null && 'rows' in parsed) {
    const rows = (parsed as { rows?: unknown }).rows
    if (Array.isArray(rows)) {
      return rows.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
    }
  }
  return []
}

function randomPassword(): string {
  return `Moran-${randomBytes(9).toString('base64url')}-9aA!`
}

/**
 * List available Supabase organizations and projects via read-only Supabase CLI calls.
 * Never mutates remote state or retrieves secret keys.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @returns installation status, login status, orgs, and project summaries.
 */
export async function listSupabaseTargets(projectDir: string): Promise<TutorialSupabaseTargets> {
  await assertNotDesktopRepo(projectDir)
  const ver = await runCli('supabase', ['--version'])
  if (!ver.ok) {
    return { installed: false, loggedIn: false, orgs: [], projects: [] }
  }
  const [orgsRes, projectsRes] = await Promise.all([
    runCli('supabase', ['orgs', 'list', '-o', 'json', '--yes']),
    runCli('supabase', ['projects', 'list', '-o', 'json', '--yes']),
  ])
  if (!orgsRes.ok && !projectsRes.ok) {
    return { installed: true, loggedIn: false, orgs: [], projects: [], error: orgsRes.stderr || projectsRes.stderr }
  }
  const rawOrgs = orgsRes.ok ? parseJsonArray(orgsRes.stdout) : []
  const rawProjects = projectsRes.ok ? parseJsonArray(projectsRes.stdout) : []
  const orgs: TutorialSupabaseOrg[] = rawOrgs.flatMap((row) => {
    const id = typeof row.id === 'string' ? row.id : ''
    const name = typeof row.name === 'string' ? row.name : id
    return id === '' ? [] : [{ id, name }]
  })
  const projects: TutorialSupabaseProject[] = rawProjects.flatMap((row) => {
    const ref = typeof row.id === 'string' ? row.id : (typeof row.ref === 'string' ? row.ref : '')
    const name = typeof row.name === 'string' ? row.name : ref
    const orgId = typeof row.organization_id === 'string' ? row.organization_id : ''
    const region = typeof row.region === 'string' ? row.region : ''
    return ref === '' ? [] : [{ ref, name, orgId, region }]
  })
  return { installed: true, loggedIn: true, orgs, projects }
}

interface ResolvedApiKeys {
  readonly publishableKey: string
  readonly secretKey: string
}

function isUsableApiKey(key: string): boolean {
  return key !== '' && !/\[REDACTED\]|[*•·]|\.\.\./u.test(key)
}

/**
 * Resolve usable publishable and admin secret keys from `supabase projects api-keys` rows.
 * Skips masked values (such as CLI v2 redacted `sb_secret_...` strings) and falls back to legacy JWT keys.
 * @param rows - parsed JSON rows returned by `supabase projects api-keys`.
 * @returns usable key pair, or null if either key is unavailable.
 */
export function resolveProjectApiKeysFromRows(rows: readonly Record<string, unknown>[]): ResolvedApiKeys | null {
  let publishableKey = ''
  let legacyAnon = ''
  let secretKey = ''
  let legacyService = ''
  for (const row of rows) {
    const key = typeof row.api_key === 'string' ? row.api_key.trim() : ''
    const name = typeof row.name === 'string' ? row.name : ''
    const type = typeof row.type === 'string' ? row.type : ''
    if (!isUsableApiKey(key)) continue
    if (type === 'publishable' || key.startsWith('sb_publishable_')) publishableKey = key
    else if (name === 'anon') legacyAnon = key
    else if (type === 'secret' || key.startsWith('sb_secret_')) secretKey = key
    else if (name === 'service_role') legacyService = key
  }
  const pub = publishableKey || legacyAnon
  const sec = secretKey || legacyService
  return pub !== '' && sec !== '' ? { publishableKey: pub, secretKey: sec } : null
}

/**
 * Build Auth Admin HTTP headers matching Supabase key format (`sb_secret_` via `apikey` only; legacy JWT with `Bearer`).
 * @param secretKey - project secret or `service_role` key.
 * @returns HTTP headers for GoTrue admin requests.
 */
export function authAdminHeaders(secretKey: string): Record<string, string> {
  // Opaque `sb_secret_` keys are not JWTs; passing them in `Authorization: Bearer` triggers HTTP 401.
  if (secretKey.startsWith('sb_secret_')) {
    return {
      apikey: secretKey,
      'content-type': 'application/json',
    }
  }
  return {
    apikey: secretKey,
    Authorization: `Bearer ${secretKey}`,
    'content-type': 'application/json',
  }
}

async function fetchProjectKeys(projectRef: string): Promise<ResolvedApiKeys | null> {
  const revealRes = await runCli(
    'supabase',
    ['projects', 'api-keys', '--project-ref', projectRef, '--reveal', '-o', 'json', '--yes'],
    { redactStdout: false },
  )
  const res = revealRes.ok
    ? revealRes
    : await runCli('supabase', ['projects', 'api-keys', '--project-ref', projectRef, '-o', 'json', '--yes'], { redactStdout: false })
  if (!res.ok) return null
  return resolveProjectApiKeysFromRows(parseJsonArray(res.stdout))
}

async function findOrCreateAuthUser(
  supabaseUrl: string,
  secretKey: string,
  email: string,
  password: string,
  role: 'teacher' | 'student',
): Promise<string> {
  const headers = authAdminHeaders(secretKey)
  const createRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { role } }),
    signal: AbortSignal.timeout(15_000),
  })
  const createText = await createRes.text()
  if (createRes.ok) {
    const created = JSON.parse(createText) as { id?: unknown; user?: { id?: unknown } }
    const id = typeof created.id === 'string' ? created.id : (typeof created.user?.id === 'string' ? created.user.id : '')
    if (id !== '') return id
  }
  // If user already exists, look up by email and rotate password cleanly for the session.
  const listRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=1&per_page=200`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(15_000),
  })
  if (!listRes.ok) {
    const errText = await listRes.text()
    throw new Error(redactSecrets(`Auth admin lookup failed (${String(listRes.status)}): ${errText}`, [secretKey, password]))
  }
  const listText = await listRes.text()
  const parsed = JSON.parse(listText) as { users?: Array<{ id?: unknown; email?: unknown }> }
  const existing = parsed.users?.find(u => typeof u.email === 'string' && u.email.toLowerCase() === email.toLowerCase())
  const userId = typeof existing?.id === 'string' ? existing.id : ''
  if (userId === '') {
    throw new Error(redactSecrets(`Could not create or locate user ${email}: ${createText}`, [secretKey, password]))
  }
  const updateRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ password, email_confirm: true, user_metadata: { role } }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!updateRes.ok) {
    const errText = await updateRes.text()
    throw new Error(redactSecrets(`Auth admin update failed (${String(updateRes.status)}): ${errText}`, [secretKey, password]))
  }
  await updateRes.text()
  return userId
}

/**
 * Provision the real Supabase schema, RLS policies, private `atlas-photos` storage bucket,
 * demo classroom, confirmed Teacher/Team1/Team2 accounts, and browser-safe `supabase-config.js`.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @param req - explicit target project ref and optional existing class ID.
 * @returns provisioning status, public config metadata, and ephemeral practice account credentials.
 */
export async function provisionSupabaseProject(
  projectDir: string,
  req: TutorialSupabaseProvisionRequest,
): Promise<TutorialSupabaseProvisionResult> {
  await assertNotDesktopRepo(projectDir)
  const ref = req.projectRef.trim()
  if (!SAFE_PROJECT_REF_RE.test(ref)) {
    return {
      ok: false, projectRef: ref, supabaseUrl: '', classId: '', schemaPath: '', configPath: '',
      teacherEmail: '', team1Email: '', team2Email: '', teacherPassword: '', team1Password: '', team2Password: '',
      error: 'Invalid Supabase project reference (expected 20 lowercase letters).',
    }
  }
  const supabaseDir = join(projectDir, 'supabase')
  await mkdir(supabaseDir, { recursive: true })
  const schemaPath = join(supabaseDir, 'schema.sql')
  await writeFile(schemaPath, ATLAS_SCHEMA_SQL, 'utf8')

  if (!(await exists(join(supabaseDir, 'config.toml')))) {
    const initRes = await runCli('supabase', ['init', '--yes'], { cwd: projectDir, timeoutMs: 30_000 })
    if (!initRes.ok) {
      return {
        ok: false, projectRef: ref, supabaseUrl: '', classId: '', schemaPath, configPath: '',
        teacherEmail: '', team1Email: '', team2Email: '', teacherPassword: '', team1Password: '', team2Password: '',
        error: initRes.stderr || initRes.errorMessage || 'supabase init failed',
      }
    }
  }

  const linkRes = await runCli('supabase', ['link', '--project-ref', ref, '--yes'], {
    cwd: projectDir, timeoutMs: 45_000,
  })
  if (!linkRes.ok) {
    // Fallback for projects where DB password prompt blocks `supabase link`: bind `.temp/project-ref` and verify Management API query.
    await ensureLinkedProjectRef(supabaseDir, ref)
    const probeRes = await runCli('supabase', ['db', 'query', 'select 1 as ok;', '--linked', '--agent=no', '-o', 'json', '--yes'], {
      cwd: projectDir, timeoutMs: 30_000,
    })
    if (!probeRes.ok) {
      return {
        ok: false, projectRef: ref, supabaseUrl: '', classId: '', schemaPath, configPath: '',
        teacherEmail: '', team1Email: '', team2Email: '', teacherPassword: '', team1Password: '', team2Password: '',
        error: linkRes.stderr || probeRes.stderr || linkRes.errorMessage || 'supabase link failed',
      }
    }
  }

  const schemaRes = await runCli('supabase', ['db', 'query', '--linked', '--agent=no', '-f', 'supabase/schema.sql', '--yes'], {
    cwd: projectDir, timeoutMs: 60_000,
  })
  if (!schemaRes.ok) {
    return {
      ok: false, projectRef: ref, supabaseUrl: '', classId: '', schemaPath, configPath: '',
      teacherEmail: '', team1Email: '', team2Email: '', teacherPassword: '', team1Password: '', team2Password: '',
      error: schemaRes.stderr || schemaRes.errorMessage || 'Applying schema.sql failed',
    }
  }

  const keys = await fetchProjectKeys(ref)
  if (keys === null) {
    return {
      ok: false, projectRef: ref, supabaseUrl: '', classId: '', schemaPath, configPath: '',
      teacherEmail: '', team1Email: '', team2Email: '', teacherPassword: '', team1Password: '', team2Password: '',
      error: 'Could not read project API keys.',
    }
  }

  const supabaseUrl = `https://${ref}.supabase.co`
  const short = ref.slice(0, 8)
  const teacherEmail = `teacher-${short}@school-atlas.moran.invalid`
  const team1Email = `team1-${short}@school-atlas.moran.invalid`
  const team2Email = `team2-${short}@school-atlas.moran.invalid`
  const teacherPassword = randomPassword()
  const team1Password = randomPassword()
  const team2Password = randomPassword()

  try {
    const [teacherId, team1Id, team2Id] = await Promise.all([
      findOrCreateAuthUser(supabaseUrl, keys.secretKey, teacherEmail, teacherPassword, 'teacher'),
      findOrCreateAuthUser(supabaseUrl, keys.secretKey, team1Email, team1Password, 'student'),
      findOrCreateAuthUser(supabaseUrl, keys.secretKey, team2Email, team2Password, 'student'),
    ])
    const classTitle = (req.classTitle?.trim() || '우리 학교 생물도감').replaceAll("'", "''")
    const requestedClass = req.classId && SAFE_UUID_RE.test(req.classId) ? `'${req.classId}'::uuid` : 'gen_random_uuid()'
    const seedSql = [
      'with cls as (',
      '  insert into public.atlas_classes (id, title)',
      `  values (${requestedClass}, '${classTitle}')`,
      '  on conflict (id) do update set title = excluded.title',
      '  returning id',
      '), mem as (',
      '  insert into public.atlas_members (class_id, user_id, role, team_number)',
      `  select cls.id, '${teacherId}'::uuid, 'teacher', 0 from cls`,
      `  union all select cls.id, '${team1Id}'::uuid, 'student', 1 from cls`,
      `  union all select cls.id, '${team2Id}'::uuid, 'student', 2 from cls`,
      '  on conflict (class_id, user_id) do update set role = excluded.role, team_number = excluded.team_number',
      ')',
      'select id::text as class_id from cls;',
    ].join('\n')

    const seedRes = await runCli('supabase', ['db', 'query', seedSql, '--linked', '--agent=no', '-o', 'json', '--yes'], {
      cwd: projectDir, timeoutMs: 30_000,
    })
    if (!seedRes.ok) {
      return {
        ok: false, projectRef: ref, supabaseUrl, classId: '', schemaPath, configPath: '',
        teacherEmail, team1Email, team2Email, teacherPassword: '', team1Password: '', team2Password: '',
        error: redactSecrets(seedRes.stderr || seedRes.errorMessage || 'Seeding class members failed', [keys.secretKey]),
      }
    }
    const rows = parseQueryRows(seedRes.stdout)
    const classId = typeof rows[0]?.class_id === 'string' ? rows[0].class_id : (req.classId ?? '')
    if (!SAFE_UUID_RE.test(classId)) {
      throw new Error('Could not resolve provisioned class ID.')
    }

    // Write ONLY browser-safe URL, publishable key, and classId (never secret keys or passwords!).
    const configPath = join(projectDir, 'supabase-config.js')
    const configBody = [
      '// Browser-safe public configuration for Our School Bio Atlas (protected by Supabase RLS).',
      `window.ATLAS_SUPABASE_CONFIG = ${JSON.stringify({ url: supabaseUrl, publishableKey: keys.publishableKey, classId }, null, 2)};`,
      '',
    ].join('\n')
    await writeFile(configPath, configBody, 'utf8')

    return {
      ok: true,
      projectRef: ref,
      supabaseUrl,
      classId,
      schemaPath,
      configPath,
      teacherEmail,
      team1Email,
      team2Email,
      teacherPassword,
      team1Password,
      team2Password,
    }
  } catch (error) {
    return {
      ok: false, projectRef: ref, supabaseUrl, classId: '', schemaPath, configPath: '',
      teacherEmail: '', team1Email: '', team2Email: '', teacherPassword: '', team1Password: '', team2Password: '',
      error: redactSecrets(
        error instanceof Error ? error.message : 'Supabase provisioning failed',
        [keys.secretKey, teacherPassword, team1Password, team2Password],
      ),
    }
  }
}

/**
 * Audit live database counts, Storage file count, RLS policy presence, and optional real client RLS checks.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @param req - target project ref and class ID.
 * @returns real DB counts and RLS check results.
 */
export async function auditSupabaseProject(
  projectDir: string,
  req: TutorialSupabaseAuditRequest,
): Promise<TutorialSupabaseAuditResult> {
  await assertNotDesktopRepo(projectDir)
  const ref = req.projectRef.trim()
  const classId = req.classId.trim()
  if (!SAFE_PROJECT_REF_RE.test(ref) || !SAFE_UUID_RE.test(classId)) {
    return {
      ok: false, total: 0, pending: 0, approved: 0, rejected: 0,
      storagePhotos: 0, rlsActive: false, bucketPrivate: false, team1Count: 0, team2Count: 0,
      error: 'Valid Supabase project ref and class ID are required.',
    }
  }
  const sql = [
    'select',
    `  (select count(*)::int from public.atlas_observations where class_id = '${classId}'::uuid) as total,`,
    `  (select count(*)::int from public.atlas_observations where class_id = '${classId}'::uuid and status = 'pending') as pending,`,
    `  (select count(*)::int from public.atlas_observations where class_id = '${classId}'::uuid and status = 'approved') as approved,`,
    `  (select count(*)::int from public.atlas_observations where class_id = '${classId}'::uuid and status = 'rejected') as rejected,`,
    `  (select count(*)::int from public.atlas_observations where class_id = '${classId}'::uuid and team_number = 1) as team1_count,`,
    `  (select count(*)::int from public.atlas_observations where class_id = '${classId}'::uuid and team_number = 2) as team2_count,`,
    `  (select count(*)::int from storage.objects where bucket_id = 'atlas-photos' and name like '${classId}/%') as storage_photos,`,
    "  (select count(*) = 3 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('atlas_classes','atlas_members','atlas_observations') and c.relrowsecurity) as rls_active,",
    "  (select coalesce(bool_and(not public), false) from storage.buckets where id = 'atlas-photos') as bucket_private;",
  ].join('\n')

  await ensureLinkedProjectRef(join(projectDir, 'supabase'), ref)
  const res = await runCli('supabase', ['db', 'query', sql, '--linked', '--agent=no', '-o', 'json', '--yes'], {
    cwd: projectDir, timeoutMs: 30_000,
  })
  if (!res.ok) {
    return {
      ok: false, total: 0, pending: 0, approved: 0, rejected: 0,
      storagePhotos: 0, rlsActive: false, bucketPrivate: false, team1Count: 0, team2Count: 0,
      error: res.stderr || res.errorMessage || 'Audit query failed',
    }
  }
  const row = parseQueryRows(res.stdout)[0] ?? {}
  const num = (k: string): number => typeof row[k] === 'number' ? row[k] : Number(row[k] ?? 0) || 0
  return {
    ok: true,
    total: num('total'),
    pending: num('pending'),
    approved: num('approved'),
    rejected: num('rejected'),
    storagePhotos: num('storage_photos'),
    rlsActive: row.rls_active === true,
    bucketPrivate: row.bucket_private === true,
    team1Count: num('team1_count'),
    team2Count: num('team2_count'),
  }
}
