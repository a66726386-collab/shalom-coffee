"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";

type Order = {
  id: number; name: string; menu: string; temperature: string | null; quantity: number;
  status: string; created_at: string; completed_at?: string | null; call_count: number;
  order_group_id?: string | null;
};
type Group = { key: string; groupId: string | null; name: string; rows: Order[]; call_count: number; completed_at: string };
const label = (o: Order) => o.menu === "아메리카노" ? (o.temperature === "HOT" ? "핸드드립 핫 아메리카노" : "콜드브루 아이스 아메리카노") : o.menu === "청귤 캐모마일 티" ? "청귤 캐모마일 티 (HOT)" : o.menu;
const icon = (o: Order) => o.menu === "아메리카노" ? (o.temperature === "ICE" ? "🧊" : "☕") : o.menu === "청귤 캐모마일 티" ? "🌼" : "🍎";
const CALL_SCREEN_TIME = 10000;
const DISPLAY_TIME = 10 * 60 * 1000;
const playDrinkReadySound = () => { try { const a = new Audio("/sounds/drink-ready.mp3"); a.volume = 1; void a.play().catch(console.error); } catch (e) { console.error(e); } };
const groupRows = (rows: Order[]): Group[] => {
  const map = new Map<string, Order[]>();
  rows.forEach(o => { const key = o.order_group_id || `legacy-${o.id}`; map.set(key,[...(map.get(key)||[]),o]); });
  return [...map.entries()].map(([key,items])=>({
    key, groupId: items[0].order_group_id ?? null, name: items[0].name, rows: items,
    call_count: Math.max(...items.map(x=>x.call_count||0)),
    completed_at: items.reduce((latest,o)=>!latest || (o.completed_at||"")>latest ? (o.completed_at||"") : latest,""),
  })).sort((a,b)=>b.completed_at.localeCompare(a.completed_at));
};

export default function DisplayPage() {
  const [orders,setOrders] = useState<Order[]>([]);
  const [loading,setLoading] = useState(true);
  const [callingGroups,setCallingGroups] = useState<Group[]|null>(null);
  const callTimer = useRef<ReturnType<typeof setTimeout>|null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout>|null>(null);
  const knownCounts = useRef(new Map<string,number>());
  const initialized = useRef(false);
  const pendingCallKeys = useRef(new Set<string>());

  const fetchOrders = async () => {
    const cutoff = new Date(Date.now()-DISPLAY_TIME).toISOString();
    const {data,error} = await supabase.from("orders")
      .select("id,name,menu,temperature,quantity,status,created_at,completed_at,call_count,order_group_id")
      .eq("status","completed").gte("completed_at",cutoff).order("completed_at",{ascending:false});
    if(error){console.error("완료 주문 불러오기 오류:",error);setLoading(false);return;}
    setOrders((data||[]) as Order[]);
    setLoading(false);
  };
  const groups = useMemo(()=>groupRows(orders),[orders]);
  const showCalls = (items: Group[]) => {
    if(!items.length)return;
    if(callTimer.current)clearTimeout(callTimer.current);
    playDrinkReadySound(); setCallingGroups(items);
    callTimer.current=setTimeout(()=>setCallingGroups(null),CALL_SCREEN_TIME);
  };

  useEffect(()=>{
    void (async () => {
      await fetchOrders();
      const cutoff = new Date(Date.now()-DISPLAY_TIME).toISOString();
      const { data } = await supabase.from("orders")
        .select("id,name,menu,temperature,quantity,status,created_at,completed_at,call_count,order_group_id")
        .eq("status","completed").gte("completed_at",cutoff);
      groupRows((data || []) as Order[]).forEach(g => knownCounts.current.set(g.key,g.call_count));
      initialized.current = true;
    })();
    const channel=supabase.channel("display-orders")
      .on("postgres_changes",{event:"*",schema:"public",table:"orders"},()=>{
        if(refreshTimer.current)clearTimeout(refreshTimer.current);
        // 여러 주문 행이 한 번에 완료될 때 묶음 전체를 다시 조회합니다.
        refreshTimer.current=setTimeout(async()=>{
          const before = new Map(knownCounts.current);
          await fetchOrders();
          const cutoff = new Date(Date.now()-DISPLAY_TIME).toISOString();
          const {data} = await supabase.from("orders").select("id,name,menu,temperature,quantity,status,created_at,completed_at,call_count,order_group_id").eq("status","completed").gte("completed_at",cutoff);
          const fresh=(data||[]) as Order[];
          const nextGroups=groupRows(fresh);
          const newlyReady=nextGroups.filter(g=>{
            const prev=before.get(g.key);
            return initialized.current && (prev===undefined || g.call_count>prev);
          });
          nextGroups.forEach(g=>knownCounts.current.set(g.key,g.call_count));
          if(newlyReady.length)showCalls(newlyReady);
        },450);
      }).subscribe();
    const expiry=setInterval(()=>setOrders(cur=>cur.filter(o=>o.completed_at && new Date(o.completed_at).getTime()>Date.now()-DISPLAY_TIME)),30000);
    return ()=>{clearInterval(expiry);if(refreshTimer.current)clearTimeout(refreshTimer.current);if(callTimer.current)clearTimeout(callTimer.current);supabase.removeChannel(channel);};
  },[]);

  if(callingGroups?.length){
    return <main className="min-h-screen bg-[#5D4037] text-white flex items-center justify-center px-10"><div className="w-full max-w-[1700px] text-center"><div className="text-[10rem] leading-none">🔔</div><p className="mt-8 text-6xl font-bold">음료가 나왔습니다!</p><div className="mt-8 space-y-5">{callingGroups.map(g=><div key={g.key} className="rounded-3xl bg-white/10 px-8 py-6"><h1 className="text-[6rem] font-black leading-tight break-keep">{g.name}님</h1><div className="mt-3 flex flex-wrap justify-center gap-x-6 gap-y-2 text-3xl font-bold">{g.rows.map(o=><span key={o.id}>{icon(o)} {label(o)} {o.quantity}잔</span>)}</div></div>)}</div><p className="mt-10 text-5xl font-bold">카운터에서 받아가 주세요 😊</p><p className="mt-12 text-2xl opacity-70">샬롬커피 · 주님의교회 청년청소년부</p></div></main>;
  }
  if(loading)return <main className="min-h-screen bg-[#F8F5EF] flex items-center justify-center"><div className="text-center"><div className="text-8xl">☕</div><h1 className="mt-8 text-6xl font-black text-[#3E2723]">샬롬커피</h1><p className="mt-5 text-4xl text-gray-500">준비 중입니다...</p></div></main>;

  return <main className="min-h-screen bg-[#F8F5EF] flex flex-col"><header className="px-8 pt-8 text-center"><div className="text-6xl">☕</div><h1 className="mt-2 text-5xl font-black text-[#3E2723]">샬롬커피</h1><p className="mt-3 text-3xl font-semibold text-[#795548]">주님의교회 청년청소년부</p></header><div className="flex flex-1 items-center justify-center px-8 py-8">
    {groups.length===0?<div className="w-full max-w-[1400px] rounded-[3rem] bg-white p-16 text-center shadow-xl"><div className="text-9xl">☕</div><h2 className="mt-8 text-7xl font-black text-[#3E2723]">음료를 준비하고 있습니다</h2><p className="mt-6 text-4xl text-gray-500">음료가 준비되면 이 화면에 알려드립니다.</p></div>:<div className="w-full max-w-[1500px]"><div className="mb-8 text-center"><h2 className="text-5xl font-black text-[#3E2723]">음료가 준비되었습니다</h2><p className="mt-3 text-3xl text-gray-500">아래 이름과 주문 내역을 확인해주세요</p></div><div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">{groups.map(g=><div key={g.key} className="rounded-[2.5rem] bg-white p-8 text-center shadow-xl"><h3 className="mt-2 text-5xl font-black text-[#3E2723]">{g.name}님</h3><div className="mt-6 space-y-3 rounded-3xl bg-[#F8F5EF] px-5 py-5">{g.rows.map(o=><div key={o.id} className="flex items-center justify-between gap-3 text-left"><span className="text-xl font-bold text-[#5D4037]">{icon(o)} {label(o)}</span><span className="whitespace-nowrap text-2xl font-black text-gray-700">{o.quantity}잔</span></div>)}</div><p className="mt-5 text-2xl font-black text-[#795548]">음료 나왔습니다!</p></div>)}</div></div>}
    </div><footer className="pb-6 text-center"><p className="text-xl text-gray-400">음료가 준비된 후 10분 동안 표시됩니다.</p></footer></main>;
}
