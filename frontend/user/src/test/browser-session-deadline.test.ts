import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { watchBrowserSession } from "../../../shared/session-renewal";

let cookie = "";
const jwt = (seconds: number) =>
 "test." + btoa(JSON.stringify({exp: Date.now()/1000 + seconds, keyId:"example", uid:"demo"})) + ".sig";
beforeEach(() => {
 vi.useFakeTimers();
 vi.setSystemTime(1_800_000_000_000);
 cookie = "";
 vi.spyOn(document,"cookie","get").mockImplementation(()=>cookie);
});
afterEach(() => {vi.clearAllTimers();vi.useRealTimers();vi.restoreAllMocks()});

test("a renewed cookie survives its original deadline and expires without a profile request", () => {
 cookie="nz-jwt="+jwt(2);
 const end=vi.fn();
 const stop=watchBrowserSession(end);
 try {
  vi.advanceTimersByTime(1000);
  const next=jwt(5);
  cookie="nz-jwt="+next;
  vi.advanceTimersByTime(1500);
  expect(end).not.toHaveBeenCalled();
  vi.advanceTimersByTime(3502);
  expect(end).toHaveBeenCalledExactlyOnceWith(next);
 } finally { stop() }
});

test("a removed cookie is noticed on restore and unmount detaches listeners", () => {
 cookie="nz-jwt="+jwt(10);
 const end=vi.fn();
 const stop=watchBrowserSession(end);
 cookie="";
 window.dispatchEvent(new Event("pageshow"));
 expect(end).toHaveBeenCalledExactlyOnceWith("");
 stop();
 window.dispatchEvent(new Event("focus"));
 vi.advanceTimersByTime(12000);
 expect(end).toHaveBeenCalledTimes(1);
});

test("a session with no readable cookie is not mistaken for an expired session", () => {
 const end=vi.fn();
 const stop=watchBrowserSession(end);
 try {
  window.dispatchEvent(new Event("focus"));
  expect(end).not.toHaveBeenCalled();
 } finally {stop()}
});
