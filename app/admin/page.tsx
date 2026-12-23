"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

type Order = {
  id: string;
  name: string;
  menu: string;
  temperature: string | null;
  taste: string | null;
  quantity: number;
  status: string;
  created_at: string;
  completed_at: string | null;
};

const getMenuLabel = (order: Order) => {
  if (order.menu === "아메리카노" && order.temperature === "HOT") return "핸드드립 핫 아메리카노";
  if (order.menu === "아메리카노" && order.temperature === "ICE") return "콜드브루 아이스 아메리카노";
  if (order.menu === "사과 아이스티") return "사과 아이스티";
  if (order.menu === "청귤 캐모마일 티") return "청귤 캐모마일 티 (HOT)";
  return order.menu;
};

const getLocalDateString = () => {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;

  return new Date(now.getTime() - offset)
    .toISOString()
    .slice(0, 10);
};

const getDateRange = (date: string) => {
  const start = new Date(`${date}T00:00:00`);
  const end = new Date(`${date}T23:59:59.999`);

  return {
    start: start.toISOString(),
    end: end.toISOString(),
  };
};

export default function AdminPage() {
  const router = useRouter();

  const [selectedDate, setSelectedDate] = useState(
    getLocalDateString()
  );
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [isCafeOpen, setIsCafeOpen] = useState(true);
  const [updatingCafeOpen, setUpdatingCafeOpen] = useState(false);
  const [isColdBrewAvailable, setIsColdBrewAvailable] = useState(true);
  const [updatingColdBrew, setUpdatingColdBrew] = useState(false);
  const [chamomileRemaining, setChamomileRemaining] = useState<number | null>(null);
  const [chamomileQuantityInput, setChamomileQuantityInput] = useState("1");
  const [updatingChamomileInventory, setUpdatingChamomileInventory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  const fetchOrders = async () => {
    const { start, end } = getDateRange(selectedDate);

    const { data, error } = await supabase
      .from("orders")
      .select(
        "id, name, menu, temperature, taste, quantity, status, created_at, completed_at"
      )
      .gte("created_at", start)
      .lte("created_at", end)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("정산 데이터 불러오기 오류:", error);
      setErrorMessage("정산 데이터를 불러오지 못했습니다.");
      setOrders([]);
      return;
    }

    setOrders(data ?? []);
    setErrorMessage("");
  };

  // 관리자 로그인 확인
  useEffect(() => {
    const checkAuth = async () => {
      const { data } = await supabase.auth.getSession();

      if (!data.session) {
        router.replace("/admin/login");
        return;
      }

      setCheckingAuth(false);
    };

    checkAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        router.replace("/admin/login");
      }
    });

    return () => subscription.unsubscribe();
  }, [router]);

  // 선택한 날짜의 주문 불러오기
  useEffect(() => {
    if (checkingAuth) return;

    setLoading(true);

    fetchOrders().finally(() => {
      setLoading(false);
    });
  }, [selectedDate, checkingAuth]);

  // orders 테이블 Realtime
  // 키친에서 수령 완료 / 음료 완성 / 새 주문 등의 변경이 생기면
  // 관리자 정산 화면도 즉시 다시 불러온다.
  useEffect(() => {
    if (checkingAuth) return;

    const channel = supabase
      .channel("admin-orders-realtime")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
        },
        () => {
          fetchOrders();
        }
      )
      .subscribe((status) => {
        console.log("관리자 정산 Realtime:", status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [checkingAuth, selectedDate]);

  const stats = useMemo(() => {
    const totalOrders = orders.length;

    const totalCups = orders.reduce(
      (sum, order) => sum + Number(order.quantity || 0),
      0
    );

    const hotAmericanoCups = orders
      .filter((order) => order.menu === "아메리카노" && order.temperature === "HOT")
      .reduce(
        (sum, order) => sum + Number(order.quantity || 0),
        0
      );

    const coldBrewCups = orders
      .filter((order) => order.menu === "아메리카노" && order.temperature === "ICE")
      .reduce(
        (sum, order) => sum + Number(order.quantity || 0),
        0
      );

    const appleTeaCups = orders
      .filter((order) => order.menu === "사과 아이스티")
      .reduce(
        (sum, order) => sum + Number(order.quantity || 0),
        0
      );

    const chamomileTeaCups = orders
      .filter((order) => order.menu === "청귤 캐모마일 티")
      .reduce((sum, order) => sum + Number(order.quantity || 0), 0);

    const pickedUpOrders = orders.filter(
      (order) => order.status === "picked_up"
    );

    const pickedUpCups = pickedUpOrders.reduce(
      (sum, order) => sum + Number(order.quantity || 0),
      0
    );

    return {
      totalOrders,
      totalCups,
      hotAmericanoCups,
      coldBrewCups,
      appleTeaCups,
      chamomileTeaCups,
      pickedUpOrders: pickedUpOrders.length,
      pickedUpCups,
    };
  }, [orders]);

  const formatTime = (value: string) =>
    new Date(value).toLocaleTimeString("ko-KR", {
      hour: "2-digit",
      minute: "2-digit",
    });

  const getStatusText = (status: string) => {
    if (status === "pending") return "제조 대기";
    if (status === "completed") return "음료 나옴";
    if (status === "picked_up") return "수령 완료";
    return status;
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id)
        ? prev.filter((item) => item !== id)
        : [...prev, id]
    );
  };

  const toggleAll = () => {
    setSelectedIds((prev) =>
      prev.length === orders.length
        ? []
        : orders.map((order) => order.id)
    );
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.length === 0 || deleting) return;

    if (
      !window.confirm(
        `선택한 주문 ${selectedIds.length}건을 삭제하시겠습니까?\n삭제하면 정산에서도 사라집니다.`
      )
    ) {
      return;
    }

    setDeleting(true);

    const { error } = await supabase
      .from("orders")
      .delete()
      .in("id", selectedIds);

    if (error) {
      console.error("주문 삭제 오류:", error);
      alert("주문 삭제에 실패했습니다.");
      setDeleting(false);
      return;
    }

    setOrders((prev) =>
      prev.filter((order) => !selectedIds.includes(order.id))
    );
    setSelectedIds([]);
    setDeleting(false);
  };

  const fetchChamomileInventory = async () => {
    const { data, error } = await supabase
      .from("menu_inventory")
      .select("remaining")
      .eq("menu_key", "cheonggyul-chamomile")
      .maybeSingle();

    if (error) {
      console.error("청귤 캐모마일 재고 조회 오류:", error);
      return;
    }

    setChamomileRemaining(data ? Number(data.remaining) : 0);
  };

  const adjustChamomileInventory = async (mode: "add" | "set") => {
    if (updatingChamomileInventory) return;

    const quantity = Number(chamomileQuantityInput);
    if (
      !Number.isSafeInteger(quantity) ||
      quantity < 0 ||
      (mode === "add" && quantity === 0)
    ) {
      alert(mode === "add" ? "추가할 수량을 1잔 이상 입력해주세요." : "재고 수량을 0 이상의 정수로 입력해주세요.");
      return;
    }

    if (
      mode === "set" &&
      !window.confirm(`청귤 캐모마일 티의 잔여 재고를 ${quantity}잔으로 재설정할까요?`)
    ) {
      return;
    }

    setUpdatingChamomileInventory(true);

    const { data, error } = await supabase.rpc("manage_chamomile_inventory", {
      p_mode: mode,
      p_quantity: quantity,
    });

    if (error) {
      console.error("청귤 캐모마일 재고 변경 오류:", error);
      alert("재고 변경에 실패했습니다. 재고 관리 SQL이 Supabase에 적용되었는지 확인해주세요.");
      setUpdatingChamomileInventory(false);
      return;
    }

    if (typeof data === "number") {
      setChamomileRemaining(data);
    } else {
      await fetchChamomileInventory();
    }

    setUpdatingChamomileInventory(false);
    alert(
      mode === "add"
        ? `${quantity}잔 추가했습니다.`
        : `잔여 재고를 ${quantity}잔으로 재설정했습니다.`
    );
  };

  const fetchCafeOpenState = async () => {
    const { data, error } = await supabase
      .from("cafe_settings")
      .select("is_open, cold_brew_available")
      .eq("id", 1)
      .maybeSingle();

    if (error) {
      console.error("운영 상태 조회 오류:", error);
      return;
    }

    if (data) {
      setIsCafeOpen(data.is_open);
      setIsColdBrewAvailable(data.cold_brew_available);
    }
  };

  const toggleCafeOpen = async () => {
    if (updatingCafeOpen) return;

    const nextState = !isCafeOpen;
    const message = nextState
      ? "주문을 다시 받도록 변경할까요?"
      : "주문을 마감할까요?\n새로운 주문은 더 이상 접수되지 않습니다.";

    if (!window.confirm(message)) return;

    setUpdatingCafeOpen(true);

    const { error } = await supabase
      .from("cafe_settings")
      .update({
        is_open: nextState,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);

    if (error) {
      console.error("운영 상태 변경 오류:", error);
      alert("운영 상태 변경에 실패했습니다.");
      setUpdatingCafeOpen(false);
      return;
    }

    setIsCafeOpen(nextState);
    setUpdatingCafeOpen(false);
  };

  const toggleColdBrewAvailability = async () => {
    if (updatingColdBrew) return;

    const nextState = !isColdBrewAvailable;
    const message = nextState
      ? "콜드브루 판매를 다시 시작할까요?"
      : "콜드브루를 품절 처리할까요?\n키오스크에서 새 콜드브루 주문이 막히고, 아직 완성되지 않은 콜드브루 주문은 핸드드립 핫으로 변경됩니다.";

    if (!window.confirm(message)) return;

    setUpdatingColdBrew(true);
    const { error } = await supabase.rpc("set_cold_brew_available", {
      p_available: nextState,
    });

    if (error) {
      console.error("콜드브루 품절 상태 변경 오류:", error);
      alert("콜드브루 품절 상태 변경에 실패했습니다. 재고 SQL 적용 여부를 확인해주세요.");
      setUpdatingColdBrew(false);
      return;
    }

    setIsColdBrewAvailable(nextState);
    setUpdatingColdBrew(false);
  };

  useEffect(() => {
    if (checkingAuth) return;

    fetchChamomileInventory();

    const channel = supabase
      .channel("admin-chamomile-inventory")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "menu_inventory",
          filter: "menu_key=eq.cheonggyul-chamomile",
        },
        (payload) => {
          const row = payload.new as { remaining?: number };
          if (typeof row.remaining === "number") {
            setChamomileRemaining(row.remaining);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [checkingAuth]);

  useEffect(() => {
    fetchCafeOpenState();

    const channel = supabase
      .channel("admin-cafe-settings")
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
          setIsCafeOpen(setting.is_open);
          setIsColdBrewAvailable(setting.cold_brew_available);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.replace("/admin/login");
  };

  if (checkingAuth) {
    return (
      <main className="min-h-screen bg-[#F8F5EF] flex items-center justify-center px-6">
        <div className="rounded-3xl bg-white p-10 text-center shadow-xl">
          <div className="text-6xl">🔐</div>
          <p className="mt-4 text-xl font-bold text-gray-600">
            관리자 권한 확인 중...
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#F8F5EF] px-6 py-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-8">
          <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div>
              <div className="flex items-center gap-3">
            <button
              onClick={toggleCafeOpen}
              disabled={updatingCafeOpen}
              className={`rounded-xl px-5 py-3 font-bold text-white shadow transition disabled:opacity-50 ${
                isCafeOpen
                  ? "bg-green-600 hover:bg-green-700"
                  : "bg-gray-500 hover:bg-gray-600"
              }`}
            >
              {updatingCafeOpen
                ? "변경 중..."
                : isCafeOpen
                ? "🟢 주문 받는 중"
                : "🔴 주문 마감"}
            </button>

            <button
              onClick={toggleColdBrewAvailability}
              disabled={updatingColdBrew}
              className={`rounded-xl px-5 py-3 font-bold text-white shadow transition disabled:opacity-50 ${
                isColdBrewAvailable
                  ? "bg-sky-600 hover:bg-sky-700"
                  : "bg-red-600 hover:bg-red-700"
              }`}
            >
              {updatingColdBrew
                ? "변경 중..."
                : isColdBrewAvailable
                ? "🧊 콜드브루 판매 중"
                : "🔴 콜드브루 품절"}
            </button>

                <span className="text-5xl">☕</span>

                <h1 className="text-4xl font-bold text-[#3E2723]">
                  샬롬커피 정산
                </h1>
              </div>

              <p className="mt-3 text-xl text-gray-500">
                관리자 전용 정산 페이지 · 이번 행사는 모든 음료 무료 제공입니다.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <div className="rounded-2xl bg-white px-5 py-4 shadow">
                <label
                  htmlFor="date"
                  className="block text-sm font-medium text-gray-500"
                >
                  정산 날짜
                </label>

                <input
                  id="date"
                  type="date"
                  value={selectedDate}
                  onChange={(event) => {
                    setSelectedDate(event.target.value);
                    setSelectedIds([]);
                  }}
                  className="mt-2 rounded-xl border border-gray-200 px-4 py-3 text-lg font-bold text-[#3E2723] outline-none focus:border-[#795548]"
                />
              </div>

              <button
                onClick={handleLogout}
                className="rounded-2xl bg-white px-5 py-4 font-bold text-gray-600 shadow hover:bg-gray-50"
              >
                로그아웃
              </button>
            </div>
          </div>
        </header>

        {errorMessage && (
          <div className="mb-6 rounded-2xl bg-red-50 p-5 text-center text-red-600">
            {errorMessage}
          </div>
        )}

        <section className="mb-6 rounded-3xl bg-white p-7 shadow-lg">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-2xl font-bold text-[#3E2723]">
                🌼 청귤 캐모마일 티 한정 재고 관리
              </h2>
              <p className="mt-2 text-gray-500">
                현재 남은 수량을 확인하고 추가하거나 원하는 수량으로 재설정할 수 있습니다.
              </p>
              <p className="mt-3 text-3xl font-bold text-[#5D4037]">
                {chamomileRemaining === null ? "불러오는 중..." : `${chamomileRemaining}잔 남음`}
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div>
                <label
                  htmlFor="chamomile-quantity"
                  className="mb-2 block text-sm font-bold text-gray-600"
                >
                  수량
                </label>
                <input
                  id="chamomile-quantity"
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  value={chamomileQuantityInput}
                  onChange={(event) => setChamomileQuantityInput(event.target.value)}
                  className="w-full rounded-xl border border-gray-200 px-4 py-3 text-lg font-bold text-[#3E2723] outline-none focus:border-[#795548] sm:w-32"
                />
              </div>
              <button
                type="button"
                onClick={() => adjustChamomileInventory("add")}
                disabled={updatingChamomileInventory}
                className="rounded-xl bg-green-600 px-5 py-3 font-bold text-white shadow hover:bg-green-700 disabled:opacity-50"
              >
                {updatingChamomileInventory ? "변경 중..." : "＋ 한정수량 추가"}
              </button>
              <button
                type="button"
                onClick={() => adjustChamomileInventory("set")}
                disabled={updatingChamomileInventory}
                className="rounded-xl bg-[#795548] px-5 py-3 font-bold text-white shadow hover:bg-[#5D4037] disabled:opacity-50"
              >
                {updatingChamomileInventory ? "변경 중..." : "재고 재설정"}
              </button>
            </div>
          </div>
          <p className="mt-3 text-sm text-gray-400">
            예: 현재 8잔에서 20잔 추가하면 28잔이 됩니다. 재설정은 입력한 숫자로 잔여 재고를 바꿉니다.
          </p>
        </section>

        <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <p className="text-base text-gray-400">총 주문</p>
            <p className="mt-2 text-4xl font-bold text-[#3E2723]">
              {stats.totalOrders}
              <span className="ml-1 text-xl">건</span>
            </p>
          </div>

          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <p className="text-base text-gray-400">총 음료</p>
            <p className="mt-2 text-4xl font-bold text-[#3E2723]">
              {stats.totalCups}
              <span className="ml-1 text-xl">잔</span>
            </p>
          </div>

          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <p className="text-base text-gray-400">핸드드립 핫 아메리카노</p>
            <p className="mt-2 text-4xl font-bold text-[#5D4037]">
              {stats.hotAmericanoCups}
              <span className="ml-1 text-xl">잔</span>
            </p>
          </div>

          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <p className="text-base text-gray-400">
              콜드브루 아이스 아메리카노
            </p>
            <p className="mt-2 text-4xl font-bold text-[#5D4037]">
              {stats.coldBrewCups}
              <span className="ml-1 text-xl">잔</span>
            </p>
          </div>
          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <p className="text-base text-gray-400">사과 아이스티</p>
            <p className="mt-2 text-4xl font-bold text-[#5D4037]">
              {stats.appleTeaCups}
              <span className="ml-1 text-xl">잔</span>
            </p>
          </div>
          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <p className="text-base text-gray-400">청귤 캐모마일 티</p>
            <p className="mt-2 text-4xl font-bold text-[#5D4037]">
              {stats.chamomileTeaCups}<span className="ml-1 text-xl">잔</span>
            </p>
          </div>
          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <p className="text-base text-gray-400">정산 금액 · 무료 제공</p>
            <p className="mt-2 text-4xl font-bold text-[#5D4037]">0원</p>
          </div>
        </section>

        <section className="mt-6 grid gap-6 md:grid-cols-2">
          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <h2 className="text-2xl font-bold text-[#3E2723]">
              메뉴별 잔 수
            </h2>

            <div className="mt-6 space-y-4">
              <div className="flex items-center justify-between rounded-2xl bg-[#F8F5EF] px-5 py-4">
                <span className="text-gray-500">🔥 핸드드립 핫 아메리카노</span>
                <span className="text-xl font-bold text-gray-700">
                  {stats.hotAmericanoCups}잔
                </span>
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-[#F8F5EF] px-5 py-4">
                <span className="text-gray-500">🧊 콜드브루 아이스 아메리카노</span>
                <span className="text-xl font-bold text-gray-700">
                  {stats.coldBrewCups}잔
                </span>
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-[#F8F5EF] px-5 py-4">
                <span className="text-gray-500">🍎 사과 아이스티</span>
                <span className="text-xl font-bold text-gray-700">{stats.appleTeaCups}잔</span>
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-[#F8F5EF] px-5 py-4">
                <span className="text-gray-500">🌼 청귤 캐모마일 티 (HOT)</span>
                <span className="text-xl font-bold text-gray-700">{stats.chamomileTeaCups}잔</span>
              </div>
            </div>
          </div>

          <div className="rounded-3xl bg-white p-7 shadow-lg">
            <h2 className="text-2xl font-bold text-[#3E2723]">
              ☕ 수령 현황
            </h2>

            <div className="mt-6 grid grid-cols-2 gap-4">
              <div className="rounded-2xl bg-[#F8F5EF] p-5 text-center">
                <p className="text-sm text-gray-400">
                  수령 주문
                </p>
                <p className="mt-2 text-2xl font-bold text-[#5D4037]">
                  {stats.pickedUpOrders}건
                </p>
              </div>

              <div className="rounded-2xl bg-[#F8F5EF] p-5 text-center">
                <p className="text-sm text-gray-400">
                  수령 음료
                </p>
                <p className="mt-2 text-2xl font-bold text-[#5D4037]">
                  {stats.pickedUpCups}잔
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-8">
          <div className="mb-5 flex items-end justify-between">
            <div>
              <h2 className="text-2xl font-bold text-[#3E2723]">
                📋 주문 내역
              </h2>

              <p className="mt-1 text-gray-400">
                선택한 날짜의 전체 주문입니다.
              </p>
            </div>

            <div className="flex items-center gap-3">
              {selectedIds.length > 0 && (
                <span className="rounded-xl bg-[#F3EAE4] px-4 py-3 font-bold text-[#5D4037]">
                  {selectedIds.length}건 선택
                </span>
              )}

              <button
                onClick={handleDeleteSelected}
                disabled={selectedIds.length === 0 || deleting}
                className="rounded-xl bg-red-600 px-5 py-3 font-bold text-white shadow hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-gray-300"
              >
                {deleting ? "삭제 중..." : "🗑️ 선택 삭제"}
              </button>

              <button
                onClick={fetchOrders}
                className="rounded-xl bg-white px-5 py-3 font-bold text-[#5D4037] shadow hover:bg-[#F3EAE4]"
              >
                새로고침
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-3xl bg-white shadow-lg">
            {loading ? (
              <div className="p-12 text-center text-xl text-gray-400">
                정산 데이터를 불러오는 중...
              </div>
            ) : orders.length === 0 ? (
              <div className="p-12 text-center">
                <div className="text-6xl">☕</div>
                <p className="mt-4 text-xl font-bold text-gray-600">
                  해당 날짜의 주문이 없습니다.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[850px]">
                  <thead>
                    <tr className="border-b border-gray-100 bg-[#FFF8F3] text-left text-sm text-gray-500">
                      <th className="w-28 px-5 py-4 text-center">
                        <button
                          type="button"
                          onClick={toggleAll}
                          className="font-bold text-[#5D4037] hover:underline"
                        >
                          {orders.length > 0 && selectedIds.length === orders.length
                            ? "전체 해제"
                            : "전체 선택"}
                        </button>
                      </th>
                      <th className="px-5 py-4">시간</th>
                      <th className="px-5 py-4">주문자</th>
                      <th className="px-5 py-4">메뉴</th>
                      <th className="px-5 py-4">옵션</th>
                      <th className="px-5 py-4">수량</th>
                      <th className="px-5 py-4">상태</th>
                    </tr>
                  </thead>

                  <tbody>
                    {orders.map((order) => (
                      <tr
                        key={order.id}
                        className={`border-b border-gray-100 last:border-0 ${
                          selectedIds.includes(order.id) ? "bg-red-50" : ""
                        }`}
                      >
                        <td className="px-5 py-4 text-center">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(order.id)}
                            onChange={() => toggleSelected(order.id)}
                            className="h-6 w-6 cursor-pointer accent-[#5D4037]"
                            aria-label={`${order.name}님 주문 선택`}
                          />
                        </td>

                        <td className="px-5 py-4 font-medium text-gray-700">
                          {formatTime(order.created_at)}
                        </td>

                        <td className="px-5 py-4 font-bold text-[#3E2723]">
                          {order.name}님
                        </td>

                        <td className="px-5 py-4 font-bold text-gray-800">{getMenuLabel(order)}</td>

                        <td className="px-5 py-4 text-gray-500">
                          {order.menu === "아메리카노" && order.temperature === "HOT" ? "핸드드립" : order.menu === "아메리카노" && order.temperature === "ICE" ? "바로 준비" : "-"}
                        </td>

                        <td className="px-5 py-4 font-bold text-gray-700">
                          {order.quantity}잔
                        </td>

                        <td className="px-5 py-4">
                          <span
                            className={`inline-flex rounded-full px-3 py-1 text-sm font-bold ${
                              order.status === "picked_up"
                                ? "bg-green-50 text-green-700"
                                : order.status === "completed"
                                ? "bg-blue-50 text-blue-700"
                                : "bg-yellow-50 text-yellow-700"
                            }`}
                          >
                            {getStatusText(order.status)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        <p className="mt-8 text-center text-sm text-gray-400">
          샬롬커피 · 관리자 정산
        </p>
      </div>
    </main>
  );
}
