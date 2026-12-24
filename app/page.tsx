"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Step =
  | "name"
  | "menu"
  | "quantity"
  | "confirm"
  | "complete";

type Menu = "hot-americano" | "cold-brew-americano" | "apple" | "cheonggyul-chamomile";
type CartItem = { menu: Menu; quantity: number };

export default function Home() {
  const [step, setStep] = useState<Step>("name");

  const [name, setName] = useState("");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [temperature, setTemperature] = useState<"HOT" | "ICE" | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [chamomileRemaining, setChamomileRemaining] = useState<number | null>(null);
  const [isChamomileSoldOut, setIsChamomileSoldOut] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [coldBrewAvailable, setColdBrewAvailable] = useState(true);
  const [checkingOpenState, setCheckingOpenState] = useState(true);

  const refreshChamomileInventory = useCallback(async () => {
    const { data, error } = await supabase
      .from("menu_inventory")
      .select("remaining")
      .eq("menu_key", "cheonggyul-chamomile")
      .maybeSingle();

    if (error) {
      console.error("청귤 캐모마일 티 재고 조회 오류:", {
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint,
      });
      return;
    }
    if (data) {
      setChamomileRemaining(data.remaining);
      setIsChamomileSoldOut(data.remaining <= 0);
    }
  }, []);

  useEffect(() => {
    refreshChamomileInventory();
    const inventoryChannel = supabase
      .channel("kiosk-menu-inventory")
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "menu_inventory",
        filter: "menu_key=eq.cheonggyul-chamomile",
      }, (payload) => {
        const inventory = payload.new as { remaining: number };
        setChamomileRemaining(inventory.remaining);
        setIsChamomileSoldOut(inventory.remaining <= 0);
      })
      .subscribe();

    const loadOperatingState = async () => {
      const { data, error } = await supabase
        .from("cafe_settings")
        .select("is_open, cold_brew_available")
        .eq("id", 1)
        .maybeSingle();

      if (error) {
        console.error("운영 상태 확인 오류:", {
          message: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint,
        });
      } else if (data) {
        setIsOpen(data.is_open);
        setColdBrewAvailable(data.cold_brew_available);
      }

      setCheckingOpenState(false);
    };

    loadOperatingState();

    const channel = supabase
      .channel("kiosk-cafe-settings")
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "cafe_settings",
          filter: "id=eq.1",
        },
        (payload) => {
          const setting = payload.new as { is_open: boolean; cold_brew_available: boolean };
          setIsOpen(setting.is_open);
          setColdBrewAvailable(setting.cold_brew_available);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(inventoryChannel);
    };
  }, [refreshChamomileInventory]);

  const handleNameNext = () => {
    if (!name.trim()) {
      alert("주문자 이름을 입력해주세요.");
      return;
    }

    setStep("menu");
  };

  const selectMenu = (selectedMenu: Menu) => {
    if (selectedMenu === "cheonggyul-chamomile" && (!chamomileRemaining || chamomileRemaining < 1)) return;
    if (selectedMenu === "cold-brew-americano" && !coldBrewAvailable) return;
    setMenu(selectedMenu);
    setQuantity(1);
    setTemperature(selectedMenu === "hot-americano" || selectedMenu === "cheonggyul-chamomile" ? "HOT" : selectedMenu === "cold-brew-americano" ? "ICE" : null);
    setStep("quantity");
  };

  const increaseQuantity = () => {
    setQuantity((current) => menu === "cheonggyul-chamomile"
      ? Math.min(current + 1, chamomileRemaining ?? 0)
      : current + 1);
  };

  const decreaseQuantity = () => {
    setQuantity((current) => Math.max(1, current - 1));
  };

  const resetOrder = () => {
    setStep("name"); setName(""); setMenu(null); setTemperature(null);
    setQuantity(1); setCart([]); setIsSaving(false); setErrorMessage("");
  };

  const addToCart = () => {
    if (!menu) return;
    setCart((current) => {
      const existing = current.find((item) => item.menu === menu);
      return existing
        ? current.map((item) => item.menu === menu ? { ...item, quantity: item.quantity + quantity } : item)
        : [...current, { menu, quantity }];
    });
    setMenu(null); setQuantity(1); setTemperature(null); setErrorMessage(""); setStep("menu");
  };

  const updateCartQuantity = (itemMenu: Menu, delta: number) => {
    setCart((current) => current.map((item) => item.menu === itemMenu
      ? { ...item, quantity: Math.max(0, item.quantity + delta) } : item
    ).filter((item) => item.quantity > 0));
  };

  const getCartMenuLabel = (itemMenu: Menu) =>
    itemMenu === "hot-americano" ? "☕ 핸드드립 핫 아메리카노"
    : itemMenu === "cold-brew-americano" ? "🧊 콜드브루 아이스 아메리카노"
    : itemMenu === "cheonggyul-chamomile" ? "🌼 청귤 캐모마일 티 · HOT" : "🍎 사과 아이스티";

  const saveOrder = async () => {
    if (!isOpen) { alert("현재 샬롬커피 주문이 마감되었습니다."); resetOrder(); return; }
    if (!name.trim() || cart.length === 0) { alert("장바구니에 음료를 담아주세요."); return; }
    setIsSaving(true); setErrorMessage("");
    const { error } = await supabase.rpc("place_order_cart", {
      p_name: name.trim(),
      p_order_group_id: crypto.randomUUID(),
      p_items: cart.map((item) => ({ menu: item.menu, quantity: item.quantity })),
    });
    setIsSaving(false);
    if (error) {
      console.error("장바구니 주문 저장 오류:", error);
      await refreshChamomileInventory();
      const message = error.message ?? "";
      if (message.includes("캐모마일") || message.includes("재고")) setErrorMessage("청귤 캐모마일 티 재고가 부족합니다. 장바구니 수량을 확인해주세요.");
      else if (message.includes("콜드브루")) { setColdBrewAvailable(false); setErrorMessage("콜드브루가 품절되어 주문을 접수하지 못했습니다. 장바구니를 수정해주세요."); }
      else if (message.includes("마감")) setErrorMessage("현재 샬롬커피 주문이 마감되었습니다.");
      else setErrorMessage("주문 저장에 실패했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    await refreshChamomileInventory();
    setStep("complete");
    setTimeout(() => resetOrder(), 4000);
  };

  // =========================
  // 운영 상태 확인 중
  // =========================
  if (checkingOpenState) {
    return (
      <main className="min-h-screen bg-[#F8F5EF] flex items-center justify-center px-6">
        <div className="rounded-[2rem] bg-white p-12 text-center shadow-xl">
          <div className="text-7xl">☕</div>
          <h1 className="mt-6 text-4xl font-bold text-[#3E2723]">샬롬커피</h1>
          <p className="mt-4 text-xl text-gray-500">
            운영 상태를 확인하는 중입니다...
          </p>
        </div>
      </main>
    );
  }

  // =========================
  // 주문 마감
  // =========================
  if (!isOpen) {
    return (
      <main className="min-h-screen bg-[#F8F5EF] flex items-center justify-center px-6">
        <div className="w-full max-w-4xl text-center">
          <div className="rounded-[2rem] bg-white p-14 shadow-xl">
            <div className="text-8xl">☕</div>
            <h1 className="mt-7 text-5xl font-bold text-[#3E2723]">
              현재 주문이 마감되었습니다.
            </h1>
            <p className="mt-6 text-2xl text-gray-500">
              샬롬커피 운영이 시작되면 다시 주문해주세요.
            </p>
          </div>
          <p className="mt-7 text-base text-gray-400">
            주님의교회 청년청소년부 · 샬롬커피
          </p>
        </div>
      </main>
    );
  }

  // =========================
  // ① 주문 완료
  // =========================
  if (step === "complete") {
    return (
      <main className="min-h-screen bg-[#F8F5EF] flex items-center justify-center px-6">
        <div className="w-full max-w-4xl text-center">
          <div className="rounded-[2rem] bg-white p-12 shadow-xl">
            <div className="mb-8 text-8xl">☕</div>

            <h1 className="text-5xl font-bold text-[#3E2723]">
              주문이 완료되었습니다!
            </h1>

            <p className="mt-8 text-2xl leading-relaxed text-gray-600">
              <strong className="text-[#5D4037]">{name}님</strong>의 주문이
              접수되었습니다.
            </p>

            <div className="mt-9 rounded-3xl bg-[#F8F5EF] p-8 text-left">
              {cart.map((item) => (
                <div key={item.menu} className="flex justify-between border-b border-[#E7D7C8] py-3 text-xl font-bold text-[#5D4037]">
                  <span>{getCartMenuLabel(item.menu)}</span><span>{item.quantity}잔</span>
                </div>
              ))}
              <p className="mt-6 text-center text-2xl font-medium text-gray-700">주문하신 음료는 카운터에서 받아주세요.</p>
            </div>

            <p className="mt-8 text-xl text-gray-500">
              잠시 후 처음 화면으로 돌아갑니다.
            </p>
          </div>

          <p className="mt-8 text-base text-gray-400">
            주님의교회 청년청소년부 · 샬롬커피
          </p>
        </div>
      </main>
    );
  }

  // =========================
  // ② 이름 입력
  // =========================
  if (step === "name") {
    return (
      <main className="min-h-screen bg-[#F8F5EF] flex items-center justify-center px-6 py-8">
        <div className="w-full max-w-4xl text-center">
          <div className="mb-8">
            <div className="mb-4 text-8xl">☕</div>

            <h1 className="text-6xl font-bold tracking-tight text-[#3E2723]">
              샬롬커피
            </h1>

            <p className="mt-5 text-2xl text-[#795548]">
              따뜻한 마음을 담은 무료 커피
            </p>

            <div className="mx-auto mt-6 max-w-3xl rounded-3xl border-2 border-[#E7D7C8] bg-white px-7 py-6 text-left shadow-sm">
              <p className="text-2xl font-bold text-[#5D4037]">주문 전 안내</p>
              <p className="mt-3 text-2xl leading-10 text-gray-600">
                🔥 따뜻한 아메리카노는 약 6분 정도 걸립니다. 주문이 밀리면 약 10분 정도 소요될 수 있습니다.
              </p>
              <p className="mt-2 text-2xl leading-10 text-gray-600">
                {coldBrewAvailable
                  ? "🧊 콜드브루 아이스 아메리카노는 바로 준비됩니다."
                  : "🔴 콜드브루 품절 · 핸드드립 핫 아메리카노를 선택해주세요."}
              </p>
              <p className="mt-2 text-2xl leading-10 text-gray-600">
                🍎 사과 아이스티는 바로 준비됩니다.
              </p>
              <p className="mt-2 text-2xl leading-10 text-gray-600">
                🌼 청귤 캐모마일 티는 따뜻하게 제공되며 24잔 한정입니다.
              </p>
              <p className="mt-2 text-xl leading-9 text-gray-500">
                콜드브루 소진 시 아이스 커피는 핸드드립 핫 커피로 제공됩니다.
              </p>
            </div>
          </div>

          <div className="rounded-[2rem] bg-white p-10 shadow-xl">
            <h2 className="text-3xl font-bold text-gray-800">
              주문자 이름을 입력해주세요
            </h2>

            <p className="mt-4 text-xl text-gray-500">
              음료가 준비되면 교회 본당 TV 화면으로 알려드립니다.
            </p>

            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleNameNext();
                }
              }}
              placeholder="이름을 입력해주세요"
              className="mt-8 w-full rounded-3xl border-2 border-gray-200 px-6 py-7 text-center text-3xl text-gray-800 outline-none transition focus:border-[#795548]"
              autoFocus
            />

            <button
              onClick={handleNameNext}
              className="mt-6 w-full rounded-3xl bg-[#5D4037] py-7 text-3xl font-bold text-white transition hover:bg-[#4E342E] active:scale-[0.98]"
            >
              다음 →
            </button>
          </div>

          <p className="mt-7 text-base text-gray-400">
            주님의교회 청년청소년부 · 샬롬커피
          </p>
        </div>
      </main>
    );
  }

  // =========================
  // ③ 메뉴 선택
  // =========================
  if (step === "menu") {
    return (
      <main className="min-h-screen bg-[#F8F5EF] px-6 py-8">
        <div className="mx-auto max-w-5xl">
          <div className="mb-8 text-center">
            <div className="text-7xl">☕</div>

            <h1 className="mt-3 text-5xl font-bold text-[#3E2723]">
              샬롬커피
            </h1>

            <p className="mt-4 text-2xl text-[#795548]">{name}님, 무엇을 주문하시겠어요?</p>
            <p className="mt-2 text-lg font-bold text-[#5D4037]">장바구니 {cart.length}종류 · {cart.reduce((sum, item) => sum + item.quantity, 0)}잔</p>
          </div>

          {errorMessage && (
            <div className="mb-6 rounded-2xl bg-red-50 p-5 text-center text-lg font-medium text-red-700">
              {errorMessage}
            </div>
          )}

          <div className="grid gap-7 md:grid-cols-2">
            <button
              onClick={() => selectMenu("hot-americano")}
              className="min-h-[320px] rounded-[2rem] bg-white p-10 text-center shadow-xl transition hover:scale-[1.02] active:scale-[0.98]"
            >
              <div className="mb-5 text-8xl">☕</div>

              <h2 className="text-4xl font-bold text-[#3E2723]">
                핸드드립 핫 아메리카노
              </h2>

              <p className="mt-4 text-2xl text-gray-500">
                약 6분 소요 · 따뜻하게
              </p>
            </button>

            <button
              onClick={() => selectMenu("cold-brew-americano")}
              disabled={!coldBrewAvailable}
              className="min-h-[320px] rounded-[2rem] bg-white p-10 text-center shadow-xl transition hover:scale-[1.02] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none"
            >
              <div className="mb-5 text-8xl">🧊</div>
              <h2 className="text-4xl font-bold text-[#3E2723]">콜드브루 아이스 아메리카노</h2>
              <p className={`mt-4 text-2xl font-bold ${coldBrewAvailable ? "text-gray-500" : "text-red-600"}`}>
                {coldBrewAvailable ? "바로 준비됩니다" : "품절 · SOLD OUT"}
              </p>
            </button>

            <button
              onClick={() => selectMenu("cheonggyul-chamomile")}
              disabled={isChamomileSoldOut || chamomileRemaining === null}
              className="min-h-[320px] rounded-[2rem] bg-white p-10 text-center shadow-xl transition hover:scale-[1.02] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 disabled:shadow-none"
            >
              <div className="mb-5 text-8xl">🌼</div>
              <h2 className="text-4xl font-bold text-[#3E2723]">청귤 캐모마일 티</h2>
              <p className="mt-4 text-2xl text-gray-500">따뜻하게 · 바로 준비</p>
              <p className={`mt-3 text-xl font-bold ${isChamomileSoldOut ? "text-red-600" : "text-[#5D4037]"}`}>
                {chamomileRemaining === null ? "재고 확인 중..." : isChamomileSoldOut ? "품절 · SOLD OUT" : `잔여 ${chamomileRemaining}잔`}
              </p>
            </button>

            <button
              onClick={() => selectMenu("apple")}
              className="min-h-[320px] rounded-[2rem] bg-white p-10 text-center shadow-xl transition hover:scale-[1.02] active:scale-[0.98]"
            >
              <div className="mb-5 text-8xl">🍎</div>

              <h2 className="text-4xl font-bold text-[#3E2723]">
                사과 아이스티
              </h2>

              <p className="mt-4 text-2xl text-gray-500">
                바로 준비됩니다
              </p>
            </button>

          </div>

          {cart.length > 0 && <button onClick={() => setStep("confirm")} className="mt-7 w-full rounded-3xl bg-[#5D4037] py-6 text-2xl font-bold text-white shadow-xl">🛒 장바구니 확인 ({cart.reduce((sum, item) => sum + item.quantity, 0)}잔) · 주문하기 →</button>}
          <button onClick={() => setStep("name")} className="mx-auto mt-7 block rounded-2xl px-7 py-4 text-xl text-gray-500 hover:bg-white">← 이름 다시 입력</button>
        </div>
      </main>
    );
  }

  // =========================
  // ⑤ 수량
  // =========================
  if (step === "quantity") {
    return (
      <main className="min-h-screen bg-[#F8F5EF] flex items-center justify-center px-6 py-8">
        <div className="w-full max-w-4xl">
          <div className="mb-8 text-center">
            <div className="text-8xl">
              {menu === "apple" ? "🍎" : menu === "cold-brew-americano" ? "🧊" : menu === "cheonggyul-chamomile" ? "🌼" : "☕"}
            </div>

            <h1 className="mt-5 text-5xl font-bold text-[#3E2723]">
              수량을 선택해주세요
            </h1>

            <p className="mt-4 text-2xl text-[#795548]">
              {menu === "hot-americano" ? "핸드드립 핫 아메리카노" : menu === "cold-brew-americano" ? "콜드브루 아이스 아메리카노" : menu === "cheonggyul-chamomile" ? "청귤 캐모마일 티 · HOT" : "사과 아이스티"}
            </p>
          </div>

          <div className="rounded-[2rem] bg-white p-12 text-center shadow-xl">
            <div className="flex items-center justify-center gap-12">
              <button
                onClick={decreaseQuantity}
                className="h-24 w-24 rounded-full bg-gray-100 text-5xl font-bold text-gray-700 transition active:scale-90"
              >
                −
              </button>

              <div className="min-w-[120px] text-7xl font-bold text-[#3E2723]">
                {quantity}
              </div>

              <button
                onClick={increaseQuantity}
                disabled={menu === "cheonggyul-chamomile" && quantity >= (chamomileRemaining ?? 0)}
                className="h-24 w-24 rounded-full bg-[#5D4037] text-5xl font-bold text-white transition active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                +
              </button>
            </div>

            <p className="mt-7 text-2xl text-gray-500">잔</p>
            {menu === "cheonggyul-chamomile" && <p className="mt-3 text-lg font-medium text-gray-500">현재 잔여 수량 {chamomileRemaining ?? "확인 중"}잔</p>}
          </div>

          <div className="mt-7 flex gap-5">
            <button
              onClick={() =>
                setStep("menu")
              }
              className="flex-1 rounded-3xl bg-white py-6 text-2xl font-bold text-gray-600 shadow-xl"
            >
              ← 이전
            </button>

            <button
              onClick={addToCart}
              className="flex-1 rounded-3xl bg-[#5D4037] py-6 text-2xl font-bold text-white shadow-xl"
            >🛒 장바구니 담기</button>
          </div>
        </div>
      </main>
    );
  }

  // 장바구니 확인
  return (
    <main className="min-h-screen bg-[#F8F5EF] flex items-center justify-center px-6 py-8">
      <div className="w-full max-w-4xl">
        <div className="mb-7 text-center"><div className="text-7xl">🛒</div><h1 className="mt-4 text-5xl font-bold text-[#3E2723]">장바구니를 확인해주세요</h1><p className="mt-3 text-xl text-[#795548]">{name}님 주문</p></div>
        <div className="rounded-[2rem] bg-white p-8 shadow-xl">
          {cart.length === 0 ? <p className="py-10 text-center text-2xl text-gray-500">장바구니가 비어 있습니다.</p> : (
            <div className="space-y-4">{cart.map((item) => (
              <div key={item.menu} className="rounded-2xl bg-[#F8F5EF] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xl font-bold text-[#3E2723]">{getCartMenuLabel(item.menu)}</p><button onClick={() => updateCartQuantity(item.menu, -item.quantity)} className="text-sm font-bold text-red-500 underline">삭제</button></div>
                <div className="mt-4 flex items-center justify-between"><span className="text-lg text-gray-500">수량</span><div className="flex items-center gap-5">
                  <button onClick={() => updateCartQuantity(item.menu, -1)} className="h-10 w-10 rounded-full bg-white text-2xl font-bold text-[#5D4037]">−</button><span className="min-w-8 text-center text-2xl font-bold text-[#3E2723]">{item.quantity}</span>
                  <button onClick={() => updateCartQuantity(item.menu, 1)} disabled={item.menu === "cheonggyul-chamomile" && item.quantity >= (chamomileRemaining ?? 0)} className="h-10 w-10 rounded-full bg-white text-2xl font-bold text-[#5D4037] disabled:opacity-30">+</button>
                </div></div>
              </div>
            ))}</div>
          )}
          {errorMessage && <div className="mt-5 rounded-2xl bg-red-50 p-4 text-center text-lg text-red-600">{errorMessage}</div>}
          <div className="mt-7 rounded-2xl bg-[#F8F5EF] p-5 text-center"><p className="text-lg text-gray-600">총 주문 수량</p><p className="mt-1 text-4xl font-black text-[#5D4037]">{cart.reduce((sum, item) => sum + item.quantity, 0)}잔</p><p className="mt-3 text-base text-gray-500">음료가 준비되면 교회 본당 TV 화면으로 알려드립니다.</p></div>
          <div className="mt-7 flex gap-4">
            <button onClick={() => setStep("menu")} disabled={isSaving} className="flex-1 rounded-3xl bg-gray-100 py-5 text-xl font-bold text-gray-600 disabled:opacity-50">＋ 메뉴 더 담기</button>
            <button onClick={saveOrder} disabled={isSaving || cart.length === 0} className="flex-1 rounded-3xl bg-[#5D4037] py-5 text-xl font-bold text-white disabled:opacity-50">{isSaving ? "주문 저장 중..." : "주문 확정하기"}</button>
          </div>
        </div>
        <button onClick={resetOrder} disabled={isSaving} className="mx-auto mt-6 block text-lg text-gray-400 underline disabled:opacity-50">처음으로</button>
      </div>
    </main>
  );
}
