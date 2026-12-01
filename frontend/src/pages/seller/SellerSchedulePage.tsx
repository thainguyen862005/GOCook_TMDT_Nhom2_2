import { Link } from 'react-router-dom';
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { SellerWorkspace } from "../../components/common/SellerWorkspace";
import {
  sellerScheduleClient,
  sellerScheduleError,
} from "../../clients/sellerScheduleClient";
import { useDocumentTitle } from "../../hooks/common/useDocumentTitle";
import type { SellerSchedule, SellerSlot } from "../../types/sellerSchedule";
import {
  canManageSlot,
  nextStartTime,
  vietnamNow,
  minuteOfDay, minuteLabel, missingRanges, rangesOverlap, bookingDayRange,
} from "../../util/scheduleTime";

function dayOffset(date: string, count: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}
function today() {
  return vietnamNow().slice(0, 10);
}
function validDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= "2000-01-01" &&
    value <= "2099-12-31" &&
    !Number.isNaN(Date.parse(value)) &&
    dayOffset(value, 0) === value
  );
}
function displayDate(value: string) {
  return value.split("-").reverse().join("/");
}
function overlapsDay(start: string, end: string, date: string) {
  return start < `${dayOffset(date, 1)}T00:00:00` && end > `${date}T00:00:00`;
}

export function SellerSchedulePage() {
  useDocumentTitle("Lịch phục vụ | GO Cook");
  const [params, setParams] = useSearchParams();
  const [now, setNow] = useState(() => vietnamNow());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(vietnamNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const paramDate = params.get("date") || "";
  const date = validDate(paramDate) ? paramDate : today();
  const lastDay =
    dayOffset(date, 6) > "2099-12-31" ? "2099-12-31" : dayOffset(date, 6);
  const [data, setData] = useState<SellerSchedule | null>(null);
  const [loadedDate, setLoadedDate] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [reload, setReload] = useState(0);
  const [start, setStart] = useState(() => nextStartTime(date, vietnamNow()) ?? "09:00");
  const [end, setEnd] = useState(() => minuteLabel(Math.min(1439, minuteOfDay(nextStartTime(date, vietnamNow()) ?? "09:00") + 180)));
  const formRef = useRef<HTMLFormElement>(null);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [removeId, setRemoveId] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    setLoadedDate("");
    setError("");
    setRemoveId(null);
    sellerScheduleClient
      .list(date, lastDay, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setLoadedDate(date);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(sellerScheduleError(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [date, lastDay, reload]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const ready = !loading && loadedDate === date && data !== null;
  const pastDay = date < now.slice(0, 10);
  const canCreate = canManageSlot(date, "23:58", now);
  const daySlots = ready
    ? data.slots.filter((slot) => slot.serviceDate === date)
    : [];
  const bookings = ready
    ? data.bookings.filter((b) => overlapsDay(b.startsAt, b.endsAt, date))
    : [];
  const slotRanges = daySlots.map(slot => ({start:minuteOfDay(slot.startTime),end:minuteOfDay(slot.endTime),available:slot.available,id:slot.id}));
  const openRanges = slotRanges.filter(slot => slot.available);
  const bookingRanges = bookings.map(booking => bookingDayRange(booking.startsAt,booking.endsAt,date));
  const blockedSlot = (slot: SellerSlot) => bookingRanges.some(range => rangesOverlap(range,{start:minuteOfDay(slot.startTime),end:minuteOfDay(slot.endTime)}));
  const formRange = {start:minuteOfDay(start),end:minuteOfDay(end)};
  const formProblem = !start || !end ? "Chọn đầy đủ giờ bắt đầu và kết thúc."
    : !canManageSlot(date,start,now) ? "Giờ bắt đầu phải sau thời điểm hiện tại."
    : start >= end ? "Giờ kết thúc phải sau giờ bắt đầu trong cùng ngày."
    : slotRanges.some(slot=>rangesOverlap(slot,formRange)) ? "Trùng với khung giờ đã thiết lập. Khung liền nhau được phép."
    : !available && bookingRanges.some(range=>rangesOverlap(range,formRange)) ? "Không thể đóng giờ đang giữ chỗ cho đơn."
    : "";
  function fillGap(startMinute:number,endMinute:number) {
    setStart(minuteLabel(startMinute)); setEnd(minuteLabel(endMinute)); setAvailable(true);
    setError(""); formRef.current?.scrollIntoView({behavior:"smooth",block:"center"});
  }
  async function action(callback: () => Promise<unknown>, message: string) {
    if (pending.current || !ready) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await callback();
      setNotice(message);
      setRemoveId(null);
      setData(null);
      setLoadedDate("");
      setReload((value) => value + 1);
    } catch (err) {
      setError(sellerScheduleError(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function navigateDay(value: string) {
    if (!busy && validDate(value)) {
      const suggested=nextStartTime(value,vietnamNow()) ?? "09:00";
      setStart(suggested); setEnd(minuteLabel(Math.min(1439,minuteOfDay(suggested)+180)));
      setParams({ date: value });
    }
  }
  function toggle(slot: SellerSlot) {
    if (!canManageSlot(slot.serviceDate, slot.startTime)) {
      setError("Khung giờ đã bắt đầu chỉ được xem, không thể thay đổi.");
      return;
    }
    void action(
      () => sellerScheduleClient.status(slot),
      "Đã cập nhật trạng thái khung giờ.",
    );
  }
  return (
    <SellerWorkspace
      title="Lịch phục vụ"
      description="Chủ động thời gian, dành trọn tâm sức cho từng bữa ăn."
    >
      <div className="chef-demo-banner">
        <strong>Lịch phục vụ · Giờ Việt Nam</strong>
        <span>
          Lịch được lưu cho tài khoản của bạn. Các khung mở liền nhau được tính chung khi nhận đơn.
        </span>
      </div>
      {notice && (
        <div className="chef-save-toast success" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="btn ghost sm"
            aria-label="Đóng thông báo"
            onClick={() => setNotice("")}
          >
            ×
          </button>
        </div>
      )}
      <section className="card stack">
        <div className="between chef-section-heading">
          <div>
            <p className="eyebrow">Kế hoạch của bạn</p>
            <h2>
              {displayDate(date)} — {displayDate(lastDay)}
            </h2>
          </div>
          <div className="row">
            <button
              className="btn secondary sm"
              disabled={busy || dayOffset(date, -7) < "2000-01-01"}
              aria-label="7 ngày trước"
              onClick={() => navigateDay(dayOffset(date, -7))}
            >
              ←
            </button>
            <button
              className="btn secondary sm"
              disabled={busy}
              onClick={() => navigateDay(today())}
            >
              Hôm nay
            </button>
            <button
              className="btn secondary sm"
              disabled={busy || dayOffset(date, 7) > "2099-12-31"}
              aria-label="7 ngày sau"
              onClick={() => navigateDay(dayOffset(date, 7))}
            >
              →
            </button>
          </div>
        </div>
        <div className="chef-week">
          {Array.from(
            {
              length: Math.min(
                7,
                Math.round(
                  (Date.parse(lastDay) - Date.parse(date)) / 86400000,
                ) + 1,
              ),
            },
            (_, index) => {
              const day = dayOffset(date, index);
              const count = ready
                ? data.bookings.filter((b) =>
                    overlapsDay(b.startsAt, b.endsAt, day),
                  ).length
                : 0;
              const open =
                ready &&
                data.slots.some((s) => s.serviceDate === day && s.available);
              return (
                <button
                  disabled={busy}
                  className={`chef-day ${index === 0 ? "is-today" : ""}`}
                  key={day}
                  aria-pressed={index === 0}
                  onClick={() => navigateDay(day)}
                >
                  <span>
                    {new Date(`${day}T12:00:00Z`).toLocaleDateString("vi-VN", {
                      weekday: "short",
                      timeZone: "UTC",
                    })}
                  </span>
                  <strong>{day.slice(8)}</strong>
                  <small>
                    {!ready
                      ? "—"
                      : count
                        ? `${count} lịch giữ chỗ`
                        : open
                          ? "Đang mở lịch"
                          : "Chưa mở lịch"}
                  </small>
                </button>
              );
            },
          )}
        </div>
      </section>
      {loading && (
        <p className="notice" role="status">
          Đang tải lịch phục vụ...
        </p>
      )}
      {error && (
        <div className="notice warm" role="alert">
          <p>{error}</p>
          <button
            className="btn secondary sm"
            disabled={busy || loading}
            onClick={() => setReload((value) => value + 1)}
          >
            Tải lại lịch
          </button>
        </div>
      )}
      {ready && <section className="card stack schedule-overview">
        <div className="between"><div><p className="eyebrow">Tổng quan theo ngày</p><h2>{displayDate(date)}</h2></div><span className="badge gray">Giờ Việt Nam · {now.slice(11,16)}</span></div>
        <div className="schedule-metrics">
          <div><span>Khung mở trong ngày</span><strong>{openRanges.length}</strong></div>
          <div><span>Khung đã đóng</span><strong>{slotRanges.length-openRanges.length}</strong></div>
          <div><span>Đơn giữ lịch</span><strong>{bookings.length}</strong></div>
        </div>
        <div className="schedule-timeline" aria-label="Lịch theo giờ trong ngày">
          <div className="schedule-axis">{[0,360,720,1080,1440].map(m=><span key={m} style={{left:`${m/14.4}%`}}>{minuteLabel(m)}</span>)}</div>
          <div className="schedule-track" aria-label="Khung giờ mở và đóng">{slotRanges.map(slot=><span key={slot.id} className={slot.available?"schedule-bar open":"schedule-bar closed"} style={{left:`${slot.start/14.4}%`,width:`${(slot.end-slot.start)/14.4}%`}} title={`${minuteLabel(slot.start)}–${minuteLabel(slot.end)} · ${slot.available?"Mở":"Đóng"}`}/>)}</div>
          <div className="schedule-track" aria-label="Lịch giữ chỗ">{bookingRanges.map((range,i)=><span key={bookings[i].id} className="schedule-bar reserved" style={{left:`${range.start/14.4}%`,width:`${(range.end-range.start)/14.4}%`}} title={`Đơn #${bookings[i].orderId}`}/>)}</div>
        </div>
        <div className="schedule-legend"><span><i className="open"/> Mở nhận nấu</span><span><i className="closed"/> Đóng</span><span><i className="reserved"/> Giữ chỗ</span></div>
      </section>}
      <div className="chef-detail-grid schedule-editor">
        <section className="card stack">
          <div>
            <p className="eyebrow">Khung giờ nhận nấu</p>
            <h2>Thiết lập lịch</h2>
          </div>
          <form
            ref={formRef}
            className="stack-sm"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canManageSlot(date, start)) {
                setError(
                  "Chọn khung giờ bắt đầu sau thời điểm hiện tại (giờ Việt Nam).",
                );
                return;
              }
              if (start >= end) {
                setError("Giờ kết thúc phải sau giờ bắt đầu trong cùng ngày.");
                return;
              }
              if (formProblem) {setError(formProblem);return;}
              void action(
                () =>
                  sellerScheduleClient.create({
                    serviceDate: date,
                    startTime: start,
                    endTime: end,
                    available,
                  }),
                "Đã lưu khung giờ.",
              );
            }}
          >
            <label className="field">
              Ngày đang xem
              <input
                required
                disabled={busy}
                type="date"
                min="2000-01-01"
                max="2099-12-31"
                value={date}
                onChange={(event) => navigateDay(event.target.value)}
              />
            </label>
            {!canCreate && (
              <p className="notice" role="status">
                {pastDay
                  ? "Ngày đã qua: chỉ xem lịch sử, không thể thêm hoặc thay đổi lịch."
                  : "Hôm nay không còn khung giờ bắt đầu hợp lệ. Vui lòng chọn ngày tiếp theo."}
              </p>
            )}
            <fieldset
              className="stack-sm schedule-fieldset"
              disabled={busy || !ready || !canCreate}
            >
              <div className="grid grid-2">
                <label className="field">
                  Từ giờ
                  <input
                    required
                    type="time"
                    min={nextStartTime(date, now)}
                    step="60"
                    value={start}
                    onChange={(event) => setStart(event.target.value)}
                  />
                </label>
                <label className="field">
                  Đến giờ
                  <input
                    required
                    type="time"
                    step="60"
                    value={end}
                    onChange={(event) => setEnd(event.target.value)}
                  />
                </label>
              </div>
              <div className="schedule-duration"><strong>{start && end ? `${start} – ${end}` : "Chưa chọn giờ"}</strong><span>{start && end && start < end ? `${Math.floor((formRange.end-formRange.start)/60)} giờ ${(formRange.end-formRange.start)%60} phút` : ""}</span></div>
              <label className="row schedule-toggle">
                <input
                  type="checkbox"
                  checked={available}
                  onChange={(event) => setAvailable(event.target.checked)}
                />{" "}
                Nhận đơn trong khung giờ này
              </label>
              {formProblem && canCreate && ready && <p className="small schedule-validation" role="status">{formProblem}</p>}
              <button className="btn" disabled={Boolean(formProblem)}>
                {busy ? "Đang lưu..." : "Lưu khung giờ"}
              </button>
            </fieldset>
            <p className="small muted">
              Chỉ tạo lịch có giờ bắt đầu sau hiện tại theo giờ Việt Nam. Không
              tạo khung chồng lên lịch đã có. Muốn đổi giờ, xóa khung chưa có
              đơn rồi tạo lại. Khung đang giữ chỗ cho đơn không thể đóng hoặc xóa (kể cả đơn chờ thanh toán).
            </p>
          </form>
        </section>
        <section className="card stack">
          <h2>Khung giờ ngày {displayDate(date)}</h2>
          {[...daySlots].sort((a,b)=>a.startTime.localeCompare(b.startTime)).map((slot) => (
            <article className={`schedule-slot stack-sm ${slot.available?"open":"closed"}`} key={slot.id}>
              <div className="between">
                <strong>
                  {slot.startTime.slice(0, 5)}–{slot.endTime.slice(0, 5)}
                </strong>
                <span className={`badge ${slot.available ? "" : "gray"}`}>
                  {`${date}T${slot.endTime.length===5?`${slot.endTime}:00`:slot.endTime}` <= now ? "Đã qua" : slot.available ? "Mở nhận nấu" : "Đóng nhận nấu"}
                </span>
              </div>
              <div className="row">
                <button
                  className="btn secondary sm"
                  disabled={
                    busy ||
                    !ready ||
                    !canManageSlot(slot.serviceDate, slot.startTime, now) || (slot.available && blockedSlot(slot))
                  }
                  onClick={() => toggle(slot)}
                >
                  {slot.available ? "Đóng khung giờ" : "Mở khung giờ"}
                </button>
                <button
                  className="btn ghost sm"
                  disabled={
                    busy ||
                    !ready ||
                    !canManageSlot(slot.serviceDate, slot.startTime, now) || blockedSlot(slot)
                  }
                  onClick={() => setRemoveId(slot.id)}
                >
                  Xóa
                </button>
              </div>
              {blockedSlot(slot) && <p className="small schedule-locked">Có đơn giữ chỗ · Không thể đóng hoặc xóa</p>}
              {!canManageSlot(slot.serviceDate, slot.startTime, now) && (
                <p className="small muted">Khung giờ đã bắt đầu · Chỉ xem</p>
              )}
              {removeId === slot.id && (
                <div className="row">
                  <span className="small">Xóa khung giờ này?</span>
                  <button
                    className="btn secondary sm"
                    disabled={
                      busy ||
                      !ready ||
                      !canManageSlot(slot.serviceDate, slot.startTime, now) || blockedSlot(slot)
                    }
                    onClick={() =>
                      void action(
                        () => sellerScheduleClient.remove(slot),
                        "Đã xóa khung giờ.",
                      )
                    }
                  >
                    Xác nhận
                  </button>
                  <button
                    className="btn ghost sm"
                    disabled={busy}
                    onClick={() => setRemoveId(null)}
                  >
                    Hủy
                  </button>
                </div>
              )}
            </article>
          ))}
          {ready && !daySlots.length && (
            <p className="muted">
              Chưa có khung giờ. Thêm lịch để có thể nhận đơn trong ngày này.
            </p>
          )}
        </section>
      </div>
      <section className="card stack">
        <div className="between">
          <h2>Lịch đang giữ chỗ</h2>
          <span className="badge gray">
            {ready ? `${bookings.length} đơn` : "—"}
          </span>
        </div>
        {bookings.map((booking) => {
          const range=bookingDayRange(booking.startsAt,booking.endsAt,date);
          const missing=missingRanges(range,openRanges);
          return <article className="chef-booking schedule-booking" key={booking.id}>
            <div className="stack-sm"><div className="between">
            <span className="chef-time">
              {displayDate(booking.startsAt.slice(0, 10))}{" "}
              {booking.startsAt.slice(11, 16)} —{" "}
              {displayDate(booking.endsAt.slice(0, 10))}{" "}
              {booking.endsAt.slice(11, 16)}
            </span>
            <strong>Đơn #{booking.orderId}</strong></div>
            <span className="badge gold">Giữ lịch · Kiểm tra thanh toán trong đơn</span>
            {booking.startsAt <= now && <p className="small muted">Giờ bắt đầu đã qua. Không thể nhận mới nếu đơn vẫn đang chờ nhận.</p>}
            {missing.length ? <div className="schedule-gap stack-sm"><strong>Chưa mở đủ lịch trong ngày này</strong>
              {missing.map(gap=>{
                const blocked=slotRanges.some(slot=>rangesOverlap(slot,gap));
                const canFill=!blocked && gap.end<=1439 && canManageSlot(date,minuteLabel(gap.start),now) && gap.start<gap.end;
                return <div key={gap.start} className="between"><span>{minuteLabel(gap.start)} – {minuteLabel(gap.end)}</span>
                  {canFill ? <button type="button" className="btn secondary sm" disabled={busy} onClick={()=>fillGap(gap.start,gap.end)}>Điền giờ còn thiếu</button>
                    : <span className="small muted">{blocked?"Kiểm tra khung đã đóng":gap.end>1439?"Vượt giới hạn trong ngày":"Đã bắt đầu / quá giờ"}</span>}</div>;
              })}</div> : <p className="small schedule-covered">Đủ khung giờ mở trong ngày này</p>}
            <Link className="btn secondary sm" to={`/seller/order-detail?id=${booking.orderId}`}>Kiểm tra đơn</Link></div>
          </article>;
        })}
        {ready && !bookings.length && (
          <p className="muted">Chưa có lịch giữ chỗ trong ngày này.</p>
        )}
        <p className="small muted">
          Lịch giữ chỗ có thể chưa thanh toán. Chỉ nhận nấu khi trạng thái VNPay đã được xác minh và escrow HELD; hãy kiểm tra trong Chi tiết đơn.
        </p>
      </section>
    </SellerWorkspace>
  );
}
