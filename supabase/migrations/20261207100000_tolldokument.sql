-- Tolldokument: tabeller for produktregister, faste opplysninger, Fortollings NO-serie og arkiv.
-- Kan kjøres i samme Supabase-prosjekt som bookingsystemet. Alt har prefikset toll_ og
-- rører ikke bookingtabellene. Trygt å kjøre flere ganger.
--
-- Tilgang: egen rolletabell (toll_members). Brukere kan logge inn med samme konto som i booking,
-- men må ha rollen "user" eller "admin" her for å se tolldokumenter.
-- Første bruker blir administrator: administratorer i booking blir administratorer her,
-- ellers den eldste kontoen. Finnes ingen kontoer ennå, blir den første som logger inn administrator.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Brukere og roller
-- ---------------------------------------------------------------------------
create table if not exists public.toll_members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  full_name text not null default '',
  role text not null default 'pending' check (role in ('admin', 'user', 'pending')),
  created_at timestamptz not null default now()
);

create or replace function public.toll_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.toll_members where user_id = auth.uid();
$$;

create or replace function public.toll_is_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.toll_members where user_id = auth.uid() and role in ('admin', 'user'));
$$;

create or replace function public.toll_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.toll_members where user_id = auth.uid() and role = 'admin');
$$;

-- Kalles av nettsiden etter innlogging. Registrerer brukeren (venter på tilgang),
-- eller gjør brukeren til administrator hvis det ikke finnes noen ennå.
create or replace function public.toll_join() returns text
language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null then return null; end if;
  lock table public.toll_members in share row exclusive mode;
  insert into public.toll_members (user_id, email, full_name, role)
  select u.id, coalesce(u.email, ''),
         coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(u.email, ''), '@', 1)),
         case when exists (select 1 from public.toll_members where role = 'admin') then 'pending' else 'admin' end
  from auth.users u where u.id = auth.uid()
  on conflict (user_id) do nothing;
  return public.toll_role();
end $$;

-- Første administrator: administratorene i bookingsystemet, ellers den eldste kontoen.
do $$
begin
  if not exists (select 1 from public.toll_members where role = 'admin') then
    if to_regclass('public.profiles') is not null then
      execute $q$
        insert into public.toll_members (user_id, email, full_name, role)
        select p.id, coalesce(u.email, ''), coalesce(nullif(p.full_name, ''), split_part(coalesce(u.email, ''), '@', 1)), 'admin'
        from public.profiles p join auth.users u on u.id = p.id
        where p.role = 'admin'
        on conflict (user_id) do update set role = 'admin'
      $q$;
    end if;
    if not exists (select 1 from public.toll_members where role = 'admin') then
      insert into public.toll_members (user_id, email, full_name, role)
      select u.id, coalesce(u.email, ''), split_part(coalesce(u.email, ''), '@', 1), 'admin'
      from auth.users u order by u.created_at limit 1
      on conflict (user_id) do update set role = 'admin';
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Produktregister
-- ---------------------------------------------------------------------------
create table if not exists public.toll_products (
  id text primary key default ('p_' || substr(gen_random_uuid()::text, 1, 8)),
  art text not null default '',
  name text not null,
  aliases text[] not null default '{}',
  hs text not null default '',
  origin text not null default '',
  price text not null default '',
  updated_at timestamptz not null default now()
);

-- Lagrer hele registeret i én transaksjon: produkter som ikke er med i listen, slettes.
create or replace function public.toll_save_products(p_products jsonb) returns setof public.toll_products
language plpgsql set search_path = public as $$
begin
  if not public.toll_is_user() then raise exception 'not allowed'; end if;
  delete from public.toll_products
  where id not in (select coalesce(e ->> 'id', '') from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) e);
  insert into public.toll_products (id, art, name, aliases, hs, origin, price, updated_at)
  select coalesce(nullif(e ->> 'id', ''), 'p_' || substr(gen_random_uuid()::text, 1, 8)),
         coalesce(e ->> 'art', ''), trim(e ->> 'name'),
         coalesce(array(select jsonb_array_elements_text(coalesce(e -> 'aliases', '[]'::jsonb))), '{}'),
         coalesce(e ->> 'hs', ''), upper(coalesce(e ->> 'origin', '')), coalesce(e ->> 'price', ''), now()
  from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) e
  where coalesce(trim(e ->> 'name'), '') <> ''
  on conflict (id) do update set
    art = excluded.art, name = excluded.name, aliases = excluded.aliases, hs = excluded.hs,
    origin = excluded.origin, price = excluded.price,
    updated_at = case when (toll_products.art, toll_products.name, toll_products.aliases, toll_products.hs, toll_products.origin, toll_products.price)
                        is distinct from (excluded.art, excluded.name, excluded.aliases, excluded.hs, excluded.origin, excluded.price)
                      then now() else toll_products.updated_at end;
  return query select * from public.toll_products order by name;
end $$;

-- Startregister (samme som i den forrige versjonen)
insert into public.toll_products (id, art, name, aliases, hs, origin, price) values
  ('p1', '1187150', 'OxyTarm 120stk;', '{"Oxytarm 120 st"}', '2106909285', 'CN', '33.00'),
  ('p2', '2913315', 'Oxytarm Plus 60stk;', '{"Oxytarm Plus 60 st"}', '2106909285', 'CN', '33.00'),
  ('p3', '1385050', 'More Woman 50stk;', '{"More Woman 50 st"}', '2106909285', 'CN', '36.50'),
  ('p4', '1340060', 'Curcumin 60stk;', '{"Curcumin 60 st"}', '2106909285', 'CN', '52.00'),
  ('p5', '', 'Immiflex 30stk;', '{}', '2106909285', 'DE', '56.75'),
  ('p6', '3069', 'Immiflex Kids 30stk;', '{"Immiflex Kids 30 st"}', '2106909285', 'CN', ''),
  ('p7', '2913279', 'ImmiFlex Complete 30 tbl;', '{"ImmiFlex Complete 30 tbl (-)"}', '2106909285', 'CN', '24.00'),
  ('p8', '', 'Coffee & Konjac 180stk;', '{}', '2106909285', 'CN', '60.00'),
  ('p9', '', 'Skingain pulver 30stk;', '{}', '2106909285', 'DE', '73.15'),
  ('p10', '', 'SkinGain tabletter 120stk;', '{}', '2106909285', 'GB', '84.00')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Faste opplysninger og Fortollings NO-serien (én rad)
-- ---------------------------------------------------------------------------
create table if not exists public.toll_settings (
  id integer primary key default 1 check (id = 1),
  sender text not null default '',
  invoice_to text not null default '',
  terms text not null default 'DAP',
  tollkreditt text not null default '',
  eori text not null default '',
  hs text not null default '',
  next_no integer not null default 2300 check (next_no > 0),
  updated_at timestamptz not null default now()
);

insert into public.toll_settings (id, sender, invoice_to, terms, tollkreditt, eori, hs, next_no) values (
  1,
  E'Immitec Norge AS\nC/O Logista lager & 3PL\nNO 956 118 131\n956 118 131 MVA\nBorgeskogen 65\n3160 Stokke\nNorge',
  E'Immitec Sverige AB\n556543-1771\nSE556543177101\nSjöviksvägen 4\n31131 Falkenberg\nSweden',
  'DAP', 'GTS041090', 'SE5565431771', '2106909285', 2300
) on conflict (id) do nothing;

-- Henter n numre fra serien. Raden låses, så to på lageret aldri får samme nummer.
create or replace function public.toll_take_numbers(n integer) returns integer
language plpgsql security definer set search_path = public as $$
declare first_no integer;
begin
  if not public.toll_is_user() then raise exception 'not allowed'; end if;
  if n is null or n < 1 or n > 500 then raise exception 'invalid count'; end if;
  update public.toll_settings set next_no = next_no + n, updated_at = now() where id = 1
  returning next_no - n into first_no;
  return first_no;
end $$;

-- ---------------------------------------------------------------------------
-- Arkiv over ferdige tolldokumenter
-- ---------------------------------------------------------------------------
create table if not exists public.toll_documents (
  id uuid primary key default gen_random_uuid(),
  shipping_no text not null default '',
  doc_date text not null default '',
  consignee text not null default '',
  total numeric(14, 2),
  data jsonb not null,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists toll_documents_created_idx on public.toll_documents (created_at desc);

create or replace function public.toll_touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists toll_documents_touch on public.toll_documents;
create trigger toll_documents_touch before update on public.toll_documents for each row execute function public.toll_touch();

-- ---------------------------------------------------------------------------
-- Tilgangsregler
-- ---------------------------------------------------------------------------
alter table public.toll_members enable row level security;
alter table public.toll_products enable row level security;
alter table public.toll_settings enable row level security;
alter table public.toll_documents enable row level security;

drop policy if exists "own or admin" on public.toll_members;
create policy "own or admin" on public.toll_members for select to authenticated using (user_id = auth.uid() or public.toll_is_admin());
drop policy if exists "admin update" on public.toll_members;
create policy "admin update" on public.toll_members for update to authenticated using (public.toll_is_admin()) with check (public.toll_is_admin());
drop policy if exists "admin delete" on public.toll_members;
create policy "admin delete" on public.toll_members for delete to authenticated using (public.toll_is_admin() and user_id <> auth.uid());

drop policy if exists "users all" on public.toll_products;
create policy "users all" on public.toll_products for all to authenticated using (public.toll_is_user()) with check (public.toll_is_user());
drop policy if exists "users read" on public.toll_settings;
create policy "users read" on public.toll_settings for select to authenticated using (public.toll_is_user());
drop policy if exists "users update" on public.toll_settings;
create policy "users update" on public.toll_settings for update to authenticated using (public.toll_is_user()) with check (public.toll_is_user());
drop policy if exists "users all" on public.toll_documents;
create policy "users all" on public.toll_documents for all to authenticated using (public.toll_is_user()) with check (public.toll_is_user());

-- Eksplisitte rettigheter, så det virker også når nye tabeller ikke eksponeres automatisk.
revoke all on public.toll_members, public.toll_products, public.toll_settings, public.toll_documents from anon;
grant select, update, delete on public.toll_members to authenticated;
grant select, insert, update, delete on public.toll_products to authenticated;
grant select, update on public.toll_settings to authenticated;
grant select, insert, update, delete on public.toll_documents to authenticated;

revoke execute on function public.toll_role(), public.toll_is_user(), public.toll_is_admin(), public.toll_join(),
  public.toll_save_products(jsonb), public.toll_take_numbers(integer) from anon, public;
grant execute on function public.toll_role(), public.toll_is_user(), public.toll_is_admin(), public.toll_join(),
  public.toll_save_products(jsonb), public.toll_take_numbers(integer) to authenticated;
