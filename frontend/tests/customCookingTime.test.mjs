import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const backend = path => readFileSync(new URL(`../../src/main/java/com/james/LMS/${path}`, import.meta.url), 'utf8');
const compiled = ts.transpileModule(source('constants/mealTimes.ts'), {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const { normalizeMealTime, isFutureMealSchedule, vietnamToday } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputText).toString('base64')}`);

test('all 1440 minute-level start times are accepted; invalid or missing values are rejected', () => {
  for(let h=0;h<24;h++) for(let m=0;m<60;m++) {
    const value = `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
    assert.equal(normalizeMealTime(value),value);
  }
  for(const value of [null,'','24:00','12:60','9:05','12:00:00','Bữa tối','08:00\n']) assert.equal(normalizeMealTime(value),'');
});
test('future validation uses Vietnam time, including midnight and date rollover', () => {
  const now = Date.parse('2026-12-01T16:42:00+07:00');
  assert.equal(isFutureMealSchedule('2026-12-01','16:43',now),true);
  assert.equal(isFutureMealSchedule('2026-12-01','16:42',now),false);
  assert.equal(isFutureMealSchedule('2026-12-01','08:15',now),false);
  assert.equal(isFutureMealSchedule('2026-12-02','00:00',now),true);
  assert.equal(isFutureMealSchedule('2026-12-02','',now),false);
  assert.equal(isFutureMealSchedule('2027-02-30','08:15',now),false);
  assert.equal(vietnamToday(Date.parse('2026-12-01T18:00:00Z')),'2026-12-02');
});
test('all live booking forms allow arbitrary minutes, and selected time is passed through', () => {
  const menu=source('pages/menu/MenuDetailPage.tsx');
  const request=source('pages/request/CookingRequestPage.tsx');
  const checkout=source('pages/checkout/CheckoutView.tsx');
  const hook=source('hooks/checkout/useCheckout.ts');
  for(const page of [menu,request,checkout]) { assert.match(page,/type="time"\s+(?:name="mealTime"\s+)?step=\{60\}/); assert.doesNotMatch(page,/option value="(?:11:30|18:30)"/); }
  assert.match(menu,/URLSearchParams\(\{ productId:.*date, time/);
  assert.match(menu,/URLSearchParams\(\{menuId:.*date,time/);
  assert.match(request,/normalizeMealTime\(timeParam\)/);
  assert.match(hook,/normalizeMealTime\(params.get\('time'\)\)/);
  assert.match(hook,/scheduledAt: `\$\{date\}T\$\{time\}:00`/);
});
test('request creation, Chef quote, acceptance and assignment share the chosen start; three-hour booking remains', () => {
  const request=backend('publiccontent/CookingRequestController.java');
  const workflow=backend('workflow/ServiceWorkflowController.java');
  assert.match(request,/CookingSchedule.parseMealTime\(data.mealTime\(\)\)/);
  assert.match(request,/addValue\("mealTime", mealHour.toString\(\)\)/);
  assert.match(request,/begin.plusHours\(3\)/);
  assert.match(workflow,/CookingSchedule.parseMealTime/);
  assert.equal((workflow.match(/requestStart\(r\)/g)||[]).length,3);
  assert.match(workflow,/"ends",starts.plusHours\(3\)/);
  assert.match(workflow,/"endTime",starts.plusHours\(3\)/);
  assert.doesNotMatch(workflow,/LocalTime.of\(/);
});
