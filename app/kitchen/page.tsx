"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";

type Status = "pending" | "confirmed" | "preparing" | "completed" | "picked_up";
type Order = {
  id: number; name: string; menu: string; temperature: string | null; taste: string | null;
  quantity: number; status: Status; created_at: string; completed_at?: string | null;
  call_count: number; order_group_id?: string | null;
};
type OrderGroup = { key: string; order_group_id: string | null; name: string; created_at: string; status: Status; rows: Order[]; ids: number[]; call_count: number };

const label = (o: Order) => o.menu === "아메리카노" ? (o.temperature === "HOT" ? "핸드드립 핫 아메리카노" : "콜드브루 아이스 아메리카노") : o.menu === "청귤 캐모마일 티" ? "청귤 캐모마일 티 (HOT)" : o.menu;
const icon = (o: Order) => o.menu === "아메리카노" ? (o.temperature === "ICE" ? "🧊" : "☕") : o.menu === "청귤 캐모마일 티" ? "🌼" : "🍎";
const note = (o: Order) => o.menu === "청귤 캐모마일 티" ? "따뜻하게 · 바로 준비" : o.menu === "아메리카노" && o.temperature === "HOT" ? "핸드드립 · 약 6분" : o.menu === "아메리카노" ? "콜드브루 · 바로 준비" : "바로 준비";
const time = (s: string) => new Date(s).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
const elapsed = (s: string) => { const n = Math.max(0, Date.now() - new Date(s).getTime()); return Math.floor(n / 60000) ? `${Math.floor(n / 60000)}분 전` : `${Math.floor(n / 1000)}초 전`; };
const playNewOrderSound = () => { try { const a = new Audio("/sounds/new-order.mp3"); a.volume = 1; void a.play().catch(console.error); } catch (e) { console.error(e); } };

const groupOrders = (rows: Order[]): OrderGroup[] => {
  const map = new Map<string, Order[]>();
  rows.forEach((o) => { const key = o.order_group_id || `legacy-${o.id}`; map.set(key, [...(map.get(key) || []), o]); });
  return [...map.entries()].map(([key, items]) => ({
    key, order_group_id: items[0].order_group_id ?? null, name: items[0].name,
    created_at: items.reduce((a, b) => a < b.created_at ? a : b.created_at, items[0].created_at),
    status: items[0].status, rows: items, ids: items.map(x => x.id),
    call_count: Math.max(...items.map(x => x.call_count ?? 0)),
  })).sort((a,b) => a.created_at.localeCompare(b.created_at));
};

export default function KitchenPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [completedOrders, setCompletedOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now());

  const fetchData = async () => {
    const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const [a,c] = await Promise.all([
      supabase.from("orders").select("*").in("status", ["pending","confirmed","preparing"]).order("created_at"),
      supabase.from("orders").select("*").eq("status","completed").gte("completed_at",cutoff).order("completed_at",{ascending:false})
    ]);
    if (a.error) console.error(a.error); else setOrders((a.data || []) as Order[]);
    if (c.error) console.error(c.error); else setCompletedOrders((c.data || []) as Order[]);
    setLoading(false);
  };

  useEffect(() => {
    void fetchData();
    const tick = setInterval(() => setNow(Date.now()),1000);
    const channel = supabase.channel("kitchen-orders")
      .on("postgres_changes",{event:"*",schema:"public",table:"orders"},(payload) => {
        if (payload.eventType === "INSERT" && (payload.new as Order).status === "pending") playNewOrderSound();
        void fetchData();
      }).subscribe();
    const expiry = setInterval(() => setCompletedOrders(cur => cur.filter(o => o.completed_at && new Date(o.completed_at).getTime() > Date.now()-600000)),30000);
    return () => { clearInterval(tick); clearInterval(expiry); supabase.removeChannel(channel); };
  }, []);

  const activeGroups = useMemo(() => groupOrders(orders), [orders]);
  const completedGroups = useMemo(() => groupOrders(completedOrders), [completedOrders]);
  const pending = activeGroups.filter(g => g.rows.some(o => o.status === "pending"));
  const preparing = activeGroups.filter(g => g.rows.every(o => o.status === "confirmed" || o.status === "preparing"));
  const setGroupStatus = async (g: OrderGroup, status: Status) => {
    setBusy(g.key);
    const patch: Partial<Order> = { status };
    if (status === "completed") { patch.completed_at = new Date().toISOString(); patch.call_count = 0; }
    const q = supabase.from("orders").update(patch);
    const result = g.order_group_id ? await q.eq("order_group_id",g.order_group_id) : await q.in("id",g.ids);
    if (result.error) { console.error(result.error); alert("주문 상태 변경에 실패했습니다."); }
    else await fetchData();
    setSelected(cur => cur.filter(x => x !== g.key)); setBusy(null);
  };
  const toggle = (key: string) => setSelected(cur => cur.includes(key) ? cur.filter(x=>x!==key) : [...cur,key]);
  const completeSelected = async () => {
    const groups = preparing.filter(g => selected.includes(g.key));
    if (!groups.length) return;
    setBusy("bulk");
    const ids = groups.flatMap(g=>g.ids);
    const {error} = await supabase.from("orders").update({status:"completed",completed_at:new Date().toISOString(),call_count:0}).in("id",ids).in("status",["confirmed","preparing"]);
    if(error){console.error(error);alert("선택 주문 완료 처리에 실패했습니다.");}
    else {setSelected([]); await fetchData();}
    setBusy(null);
  };
  const recall = async (g: OrderGroup) => {
    setBusy(`recall-${g.key}`);
    const ids = g.ids;
    const next = g.call_count + 1;
    const {error} = await supabase.from("orders").update({call_count:next}).in("id",ids).eq("status","completed");
    if(error){console.error(error);alert("재호출에 실패했습니다.");} else await fetchData();
    setBusy(null);
  };
  const pickup = async (g: OrderGroup) => {
    setBusy(`pickup-${g.key}`);
    const {error} = await supabase.from("orders").update({status:"picked_up"}).in("id",g.ids).eq("status","completed");
    if(error){console.error(error);alert("수령 완료 처리에 실패했습니다.");} else await fetchData();
    setBusy(null);
  };
  const renderItems = (g: OrderGroup) => <div className="mt-5 space-y-3 border-t pt-5">{g.rows.map(o=><div key={o.id} className="flex items-center gap-4 rounded-2xl bg-[#F8F5EF] p-4"><span className="text-4xl">{icon(o)}</span><div className="min-w-0 flex-1"><p className="text-xl font-bold text-gray-800">{label(o)}</p><p className="text-sm text-gray-500">{note(o)}</p></div><p className="whitespace-nowrap text-xl font-black text-[#5D4037]">{o.quantity}잔</p></div>)}</div>;

  return <main className="min-h-screen bg-[#F8F5EF] px-6 py-8"><div className="mx-auto max-w-7xl">
    <header className="mb-8 flex flex-wrap items-center justify-between gap-4"><div><h1 className="text-4xl font-black text-[#3E2723]">☕ 샬롬커피 주방</h1><p className="mt-2 text-gray-500">주문 묶음 단위로 확인하고 제조합니다.</p></div><div className="rounded-2xl bg-white px-6 py-4 shadow"><p className="text-sm text-gray-500">현재 주문</p><p className="text-3xl font-bold text-[#5D4037]">{activeGroups.length}건</p></div></header>
    {loading ? <div className="rounded-3xl bg-white p-12 text-center text-2xl">주문을 불러오는 중...</div> : <>
      <section><div className="mb-5 flex justify-between"><h2 className="text-2xl font-bold text-[#3E2723]">🧾 주문 확인</h2><span>{pending.length}건</span></div>
        {pending.length===0 ? <div className="rounded-3xl bg-white p-8 text-center text-gray-400">확인할 새 주문이 없습니다.</div> : <div className="grid gap-6 md:grid-cols-2">{pending.map(g=><div key={g.key} className="rounded-[2rem] bg-white p-7 shadow-xl"><div className="flex items-center justify-between border-b pb-5"><div><p className="text-sm text-gray-400">주문자</p><h2 className="text-3xl font-bold text-[#3E2723]">{g.name}님</h2><p className="text-sm text-gray-400">{time(g.created_at)}</p></div><span className="rounded-full bg-[#FFF3E8] px-4 py-2 font-bold text-[#5D4037]">새 주문</span></div>{renderItems(g)}<button onClick={()=>setGroupStatus(g,"confirmed")} disabled={busy===g.key} className="mt-5 w-full rounded-2xl bg-[#5D4037] py-5 text-xl font-bold text-white disabled:opacity-50">{busy===g.key?"처리 중...":"✅ 주문 확인"}</button></div>)}</div>}
      </section>
      <section className="mt-12"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-bold text-[#3E2723]">👨‍🍳 제조 중</h2><p className="text-sm text-gray-400">한 주문의 모든 메뉴가 한 카드에 표시됩니다.</p></div><button onClick={()=>setSelected(preparing.every(g=>selected.includes(g.key))?[]:preparing.map(g=>g.key))} className="rounded-xl bg-white px-4 py-2 font-bold text-[#5D4037] shadow">전체 선택 / 해제</button></div>
        {preparing.length===0?<div className="rounded-3xl bg-white p-8 text-center text-gray-400">제조 중인 주문이 없습니다.</div>:<div className="grid gap-6 md:grid-cols-2">{preparing.map(g=><div key={g.key} className={`rounded-[2rem] bg-white p-7 shadow-xl ${selected.includes(g.key)?"ring-4 ring-[#5D4037]":""}`}><div className="flex items-start justify-between"><label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={selected.includes(g.key)} onChange={()=>toggle(g.key)} className="h-7 w-7 accent-[#5D4037]"/><div><h2 className="text-3xl font-bold text-[#3E2723]">{g.name}님</h2><p className="text-sm text-gray-400">{elapsed(g.created_at)} · {time(g.created_at)}</p></div></label><span className="rounded-full bg-[#F3EAE4] px-3 py-2 text-sm font-bold text-[#5D4037]">{g.rows.some(o=>o.status==="preparing")?"제조 중":"제조 준비"}</span></div>{renderItems(g)}{g.rows.some(o=>o.status==="confirmed")?<button onClick={()=>setGroupStatus(g,"preparing")} disabled={busy===g.key} className="mt-5 w-full rounded-2xl bg-[#795548] py-5 text-xl font-bold text-white">▶ 제조 시작</button>:<p className="mt-5 rounded-2xl bg-[#F8F5EF] py-4 text-center font-bold text-[#795548]">제조 중입니다</p>}</div>)}</div>}
        <button onClick={completeSelected} disabled={!selected.length||busy==="bulk"} className="mt-6 w-full rounded-2xl bg-[#5D4037] py-6 text-2xl font-bold text-white disabled:opacity-40">{busy==="bulk"?"완료 처리 중...":`✅ 선택한 ${selected.length}개 주문 완성`}</button>
      </section>
      <section className="mt-12"><div className="mb-5 flex justify-between"><div><h2 className="text-2xl font-bold text-[#3E2723]">📢 음료 나옴</h2><p className="text-sm text-gray-400">완료 후 10분 동안 재호출할 수 있습니다.</p></div><span>{completedGroups.length}건</span></div>
        {completedGroups.length===0?<div className="rounded-3xl bg-white p-8 text-center text-gray-400">최근 완성된 음료가 없습니다.</div>:<div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">{completedGroups.map(g=><div key={g.key} className="rounded-[2rem] bg-white p-7 shadow-lg"><h3 className="text-3xl font-bold text-[#3E2723]">{g.name}님</h3>{renderItems(g)}<button onClick={()=>recall(g)} disabled={busy===`recall-${g.key}`} className="mt-5 w-full rounded-2xl border-2 border-[#5D4037] py-4 text-lg font-bold text-[#5D4037]">📢 다시 호출</button><button onClick={()=>pickup(g)} disabled={busy===`pickup-${g.key}`} className="mt-3 w-full rounded-2xl bg-[#795548] py-4 text-lg font-bold text-white">☕ 수령 완료</button></div>)}</div>}
      </section>
    </>}
  </div></main>;
}
