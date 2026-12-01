import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const frontend = path => readFileSync(new URL(`../src/${path}`,import.meta.url),'utf8');
const backend = path => readFileSync(new URL(`../../src/main/java/com/james/LMS/${path}`,import.meta.url),'utf8');
async function load(path) {
  const compiled=ts.transpileModule(frontend(path),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
  return import(`data:text/javascript;base64,${Buffer.from(compiled.outputText).toString('base64')}`);
}
const {dateTime}=await load('util/format.ts');
const {missingRanges,rangesOverlap,bookingDayRange,minuteLabel,canManageSlot}=await load('util/scheduleTime.ts');
const day='2026-12-01';
const reservation=bookingDayRange(`${day}T19:40:00`,`${day}T22:40:00`,day);
const range=(start,end)=>({start,end});
test('Chef date arrays and ISO strings render Vietnamese local time without timezone shift',()=>{
  assert.equal(dateTime([2026,12,1,19,40]),'01/12/2026 – 19:40');
  assert.equal(dateTime([2026,12,1,0,5,0,0]),'01/12/2026 – 00:05');
  assert.equal(dateTime('2026-12-01T19:40:00'),'01/12/2026 – 19:40');
  assert.equal(dateTime(null),'—');
  assert.equal(dateTime([2026,13,1,19,40]),'—');
});
test('exact screenshot: 20:00–23:59 leaves 19:40–20:00 uncovered',()=>{
  assert.deepEqual(missingRanges(reservation,[range(1200,1439)]),[range(1180,1200)]);
  assert.equal(minuteLabel(1180),'19:40');
});
test('adjacent open slots cover the entire reservation but a one-minute gap does not',()=>{
  assert.deepEqual(missingRanges(reservation,[range(1200,1439),range(1180,1200)]),[]);
  assert.deepEqual(missingRanges(reservation,[range(1180,1199),range(1200,1439)]),[range(1199,1200)]);
  assert.deepEqual(missingRanges(reservation,[range(1180,1205),range(1200,1360)]),[]);
});
test('half-open intervals allow touching endpoints, reject real overlap',()=>{
  assert.equal(rangesOverlap(range(1180,1200),range(1200,1439)),false);
  assert.equal(rangesOverlap(range(1180,1201),range(1200,1439)),true);
  assert.equal(rangesOverlap(reservation,range(1200,1439)),true);
});
test('past or already-started gaps cannot be filled, cross-day display is clipped',()=>{
  assert.equal(canManageSlot(day,'19:40',`${day}T19:39:59`),true);
  assert.equal(canManageSlot(day,'19:40',`${day}T19:40:00`),false);
  assert.deepEqual(bookingDayRange(`${day}T23:00:00`,'2026-12-02T02:00:00',day),range(1380,1440));
  assert.deepEqual(bookingDayRange(`${day}T23:00:00`,'2026-12-02T02:00:00','2026-12-02'),range(0,120));
});
test('new checkout and accepted quote check coverage before writing reservations; Chef keeps escrow and original hold',()=>{
  const payment=backend('service/impl/PaymentServiceImpl.java');
  const flow=backend('workflow/ServiceWorkflowController.java');
  const chef=backend('seller/orders/ChefOrderService.java');
  const coverage=backend('seller/orders/ChefScheduleCoverage.java');
  assert.ok(payment.indexOf('ChefScheduleCoverage.isCovered')<payment.indexOf('orders.saveAndFlush'));
  assert.ok(payment.indexOf('users.lockScheduleOwner')<payment.indexOf('ChefScheduleCoverage.isCovered'));
  assert.ok(flow.indexOf('requireOpenChef(((Number)o.get("chef_id"))')<flow.indexOf('INSERT INTO orders'));
  assert.match(coverage,/range_agg\(tsrange/);
  assert.match(coverage,/s.is_active=true AND s.available=true/);
  assert.match(chef,/if \(held != null && held.isAfter\(end\)\) end=held/);
  assert.match(chef,/"HELD"\.equals/);
  assert.match(chef,/booking_status='ACTIVE' AND starts_at<\? AND ends_at>\?/);
  assert.match(chef,/JsonFormat\(shape = JsonFormat.Shape.STRING\)/);
});
test('schedule UI previews overlap, protects reservations and lets Chef fill missing future gaps manually',()=>{
  const page=frontend('pages/seller/SellerSchedulePage.tsx');
  assert.match(page,/slotRanges.some\(slot=>rangesOverlap\(slot,formRange\)\)/);
  assert.match(page,/blockedSlot\(slot\)/);
  assert.match(page,/missingRanges\(range,openRanges\)/);
  assert.match(page,/fillGap\(gap.start,gap.end\)/);
  assert.match(page,/schedule-timeline/);
});
