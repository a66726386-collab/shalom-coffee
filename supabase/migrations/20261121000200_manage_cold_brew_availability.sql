-- Administrator-controlled cold brew availability and server-side order blocking.
-- Run after the initial schema and chamomile inventory migrations.

alter table public.cafe_settings
  add column if not exists cold_brew_available boolean not null default true;

create or replace function public.place_cold_brew_order(
  p_name text,
  p_quantity integer
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_is_open boolean;
  v_cold_brew_available boolean;
begin
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception '주문자 이름을 입력해주세요.';
  end if;

  if p_quantity is null or p_quantity < 1 then
    raise exception '주문 수량을 확인해주세요.';
  end if;

  select is_open, cold_brew_available
    into v_is_open, v_cold_brew_available
  from public.cafe_settings
  where id = 1
  for update;

  if not found then
    raise exception '카페 운영 설정을 찾을 수 없습니다.';
  end if;

  if not v_is_open then
    raise exception '현재 샬롬커피 주문이 마감되었습니다.';
  end if;

  if not v_cold_brew_available then
    raise exception '콜드브루가 품절되었습니다.';
  end if;

  insert into public.orders (name, menu, temperature, taste, quantity, status)
  values (trim(p_name), '아메리카노', 'ICE', null, p_quantity, 'pending');
end;
$$;

revoke all on function public.place_cold_brew_order(text, integer) from public;
grant execute on function public.place_cold_brew_order(text, integer) to anon, authenticated;

create or replace function public.set_cold_brew_available(p_available boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_available is null then
    raise exception '콜드브루 판매 상태를 확인해주세요.';
  end if;

  update public.cafe_settings
  set cold_brew_available = p_available,
      updated_at = now()
  where id = 1;

  if not found then
    raise exception '카페 운영 설정을 찾을 수 없습니다.';
  end if;

  if not p_available then
    -- Existing active orders remain accepted, but are routed to hot drip.
    update public.orders
    set temperature = 'HOT'
    where menu = '아메리카노'
      and temperature = 'ICE'
      and status in ('pending', 'confirmed', 'preparing');
  end if;
end;
$$;

revoke all on function public.set_cold_brew_available(boolean) from public;
revoke all on function public.set_cold_brew_available(boolean) from anon;
grant execute on function public.set_cold_brew_available(boolean) to authenticated;
