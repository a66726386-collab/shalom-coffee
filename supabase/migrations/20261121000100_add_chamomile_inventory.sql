-- One-time inventory and atomic order placement for the limited tea.
create table if not exists public.menu_inventory (
  menu_key text primary key,
  remaining integer not null check (remaining >= 0),
  updated_at timestamptz not null default now()
);

insert into public.menu_inventory (menu_key, remaining)
values ('cheonggyul-chamomile', 24)
on conflict (menu_key) do nothing;

alter table public.menu_inventory enable row level security;

drop policy if exists "Public can read menu inventory" on public.menu_inventory;
create policy "Public can read menu inventory"
  on public.menu_inventory for select
  to anon, authenticated
  using (true);

grant select on public.menu_inventory to anon, authenticated;

grant usage on schema public to anon, authenticated;

create or replace function public.place_chamomile_order(
  p_name text,
  p_quantity integer
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_remaining integer;
begin
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception '주문자 이름을 입력해주세요.';
  end if;

  if p_quantity is null or p_quantity < 1 then
    raise exception '주문 수량을 확인해주세요.';
  end if;

  select remaining into v_remaining
  from public.menu_inventory
  where menu_key = 'cheonggyul-chamomile'
  for update;

  if not found or v_remaining < p_quantity then
    raise exception '청귤 캐모마일 티 재고가 부족합니다.';
  end if;

  update public.menu_inventory
  set remaining = remaining - p_quantity,
      updated_at = now()
  where menu_key = 'cheonggyul-chamomile';

  insert into public.orders (name, menu, temperature, taste, quantity, status)
  values (trim(p_name), '청귤 캐모마일 티', 'HOT', null, p_quantity, 'pending');
end;
$$;

revoke all on function public.place_chamomile_order(text, integer) from public;
grant execute on function public.place_chamomile_order(text, integer) to anon, authenticated;

create or replace function public.restore_chamomile_inventory_on_order_delete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.menu = '청귤 캐모마일 티' then
    update public.menu_inventory
    set remaining = least(24, remaining + old.quantity),
        updated_at = now()
    where menu_key = 'cheonggyul-chamomile';
  end if;
  return old;
end;
$$;

drop trigger if exists restore_chamomile_inventory_after_order_delete on public.orders;
create trigger restore_chamomile_inventory_after_order_delete
  after delete on public.orders
  for each row
  execute function public.restore_chamomile_inventory_on_order_delete();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'menu_inventory'
     ) then
    alter publication supabase_realtime add table public.menu_inventory;
  end if;
end;
$$;
