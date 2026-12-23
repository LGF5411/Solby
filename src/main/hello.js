'use strict';
// "Is it you?" through Windows Hello (face, finger or PIN), and a copy that stays out of the clipboard history (Win+V).
// On other systems there is nobody to ask: 'none', false, 0.
//
// Windows offers this only as COM objects, so their methods are called here by their number in the object's table.
// A wrong number would take the whole browser down: every number and id below comes from the headers of the Windows SDK
// (10.0.28000: windows.security.credentials.ui.h, UserConsentVerifierInterop.h, asyncinfo.h), and every answer is checked.
// It runs in the main process and on its main thread on purpose, like in Chrome: the question must belong to a window of
// the process that asks. From a helper process it may open behind the browser, and face recognition may fail.
const os = require('os');

const CLASS = 'Windows.Security.Credentials.UI.UserConsentVerifier';
const VERIFIER = guid('af4f3f91-564c-4ddc-b8b5-973447627c65'); // IUserConsentVerifierStatics
const INTEROP = guid('39e050c3-4e74-441a-8dc0-b81104df949c'); // IUserConsentVerifierInterop
const INFO = guid('00000036-0000-0000-c000-000000000046'); // IAsyncInfo
// IAsyncOperation<UserConsentVerificationResult>. Ids of such combined types are computed: SHA-1 of the bytes of
// 11f47ad5-7b73-42c0-abae-878b1e16adee and the text "pinterface({9fc2b0bb-e446-44e2-aa61-9cab8f636af2};
// enum(Windows.Security.Credentials.UI.UserConsentVerificationResult;i4))" (in one line), marked as version 5.
const ANSWER = guid('fd596ffd-2318-558f-9dbe-d21df43764a5');

// Places in the tables. Every object starts with the same six: 0 QueryInterface, 1 AddRef, 2 Release, 3-5 IInspectable.
const QUERY = 0, RELEASE = 2;
const CHECK = 6, REQUEST = 7; // VERIFIER: CheckAvailabilityAsync, RequestVerificationAsync
const REQUEST_FOR = 6; // INTEROP: RequestVerificationForWindowAsync
const STATUS = 7, ERROR_CODE = 8, CANCEL = 9; // INFO
const RESULTS = 8; // IAsyncOperation: after put_Completed and get_Completed

const STARTED = 0, COMPLETED = 1, CANCELED = 2; // AsyncStatus; 3 is an error
const YES = 0; // Windows can ask, or: it was the person. 1 not present, 2 not set up, 3 forbidden by a policy, 4 busy, 5 too many attempts, 6 cancelled
const E_FAIL = -2147467259;
const RPC_E_CHANGED_MODE = -2147417850;

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const nothing = (value) => value >= 1 && value <= 3;

// In memory the first three groups of a GUID are little-endian numbers.
function guid(text) {
  const b = Buffer.from(text.replace(/-/g, ''), 'hex');
  b.subarray(0, 4).reverse();
  b.subarray(4, 6).reverse();
  b.subarray(6, 8).reverse();
  return b;
}

// Opens a part of Windows once. If that fails, it stays closed until the next start.
function once(open) {
  let got;
  return () => {
    if (got !== undefined) return got;
    got = null;
    if (process.platform !== 'win32') return got;
    try { got = open(require('koffi')); } catch (e) { console.warn('[hello] not available:', e.message); }
    return got;
  };
}

const winrt = once((koffi) => {
  const dll = koffi.load('combase.dll');
  const init = dll.func('int32_t __stdcall RoInitialize(int type)');
  const api = {
    koffi,
    makeString: dll.func('int32_t __stdcall WindowsCreateString(const char16_t *text, uint32_t length, _Out_ void **string)'),
    dropString: dll.func('int32_t __stdcall WindowsDeleteString(void *string)'),
    factory: dll.func('int32_t __stdcall RoGetActivationFactory(void *name, const void *iid, _Out_ void **factory)'),
    // The shapes of the methods. The first argument is always the object itself.
    release: koffi.proto('uint32_t', ['void *']),
    plain: koffi.proto('int32_t', ['void *']),
    number: koffi.proto('int32_t', ['void *', koffi.out('int32_t *')]),
    object: koffi.proto('int32_t', ['void *', koffi.out('void **')]),
    query: koffi.proto('int32_t', ['void *', 'const void *', koffi.out('void **')]),
    request: koffi.proto('int32_t', ['void *', 'void *', koffi.out('void **')]),
    requestFor: koffi.proto('int32_t', ['void *', 'void *', 'void *', 'const void *', koffi.out('void **')])
  };
  // Chromium has already done this on its main thread (as single-threaded, 0); another mode is just as good.
  const hr = init(0);
  if (hr < 0 && hr !== RPC_E_CHANGED_MODE) throw new Error('RoInitialize ' + hex(hr));
  return api;
});

const hex = (hr) => '0x' + (hr >>> 0).toString(16).padStart(8, '0');

function call(obj, place, type, ...args) {
  const { koffi } = winrt();
  const table = obj && koffi.decode(obj, 'void *');
  const method = table && koffi.decode(table, place * koffi.sizeof('void *'), 'void *');
  if (!method) throw new Error('an empty pointer from Windows');
  return koffi.call(method, type, obj, ...args);
}

// Asks for an object, hands it over and lets it go afterwards, whatever happens.
// get(out) → HRESULT; use(object) → a record { hr, status, value }.
async function hold(get, use, drop) {
  const out = [null];
  const hr = get(out);
  if (hr < 0 || !out[0]) return { hr: hr < 0 ? hr : E_FAIL };
  try { return await use(out[0]); } finally { drop(out[0]); }
}

const release = (obj) => call(obj, RELEASE, winrt().release);
const withString = (text, use) => hold((out) => winrt().makeString(text, text.length, out), use, winrt().dropString);
const withFactory = (iid, use) => withString(CLASS, (name) => hold((out) => winrt().factory(name, iid, out), use, release));

// Waits for an operation of Windows without holding up the browser: { hr, status, value }.
// It is called off when nobody needs the answer any more, so that no question stays behind on the screen.
const follow = (op, limit, gone) => hold((out) => call(op, QUERY, winrt().query, INFO, out), async (info) => {
  const { number, plain } = winrt();
  const end = Date.now() + limit;
  const out = [STARTED];
  for (;;) {
    const hr = call(info, STATUS, number, out);
    if (hr < 0) return { hr };
    if (out[0] !== STARTED) break;
    if (gone() || Date.now() > end) {
      call(info, CANCEL, plain); // whatever it says: for us there is no answer
      return { hr: 0, status: CANCELED };
    }
    await nap(40);
  }
  const status = out[0];
  if (status === CANCELED) return { hr: 0, status };
  if (status !== COMPLETED) return { hr: call(info, ERROR_CODE, number, out) < 0 || out[0] >= 0 ? E_FAIL : out[0], status };
  const hr = call(op, RESULTS, number, out);
  return hr < 0 ? { hr, status } : { hr, status, value: out[0] };
}, release);

// The two questions as Windows answers them: hr below 0 means that Windows did not manage to answer.
async function check(limit = 10000) {
  if (!winrt()) return { hr: E_FAIL };
  return withFactory(VERIFIER, (f) => hold((out) => call(f, CHECK, winrt().object, out), (op) => follow(op, limit, () => false), release));
}

// The way that names the window is documented since Windows 11 (22000). Windows 10 puts the question over the active
// window of the thread that asks. Chrome makes the same choice.
async function verify(win, message, { limit = 180000, named = Number(os.release().split('.')[2]) >= 22000 } = {}) {
  if (!winrt()) return { hr: E_FAIL };
  const { request, requestFor } = winrt();
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE();
  const answer = (op) => follow(op, limit, () => win.isDestroyed());
  return withString(message, (text) => withFactory(named ? INTEROP : VERIFIER, (f) => hold(
    named ? (out) => call(f, REQUEST_FOR, requestFor, hwnd, text, ANSWER, out) : (out) => call(f, REQUEST, request, text, out), answer, release)));
}

// 'yes': Windows can ask. 'none': no face, finger or PIN is set up, or a policy forbids it. 'error': no way to find out.
async function available() {
  if (process.platform !== 'win32') return 'none';
  try {
    const { value } = await check();
    return value === undefined ? 'error' : nothing(value) ? 'none' : 'yes';
  } catch (e) {
    console.warn('[hello]', e.message);
    return 'error';
  }
}

let asking = false;

// 'ok': recognised. 'no': cancelled, not recognised, too many attempts. 'none': Windows has nothing to ask with.
async function ask(win, message) {
  if (asking) return 'no'; // a yes belongs to the words the person has read, so one question at a time
  asking = true;
  try {
    const can = await available();
    if (can === 'none') return 'none';
    if (!win || win.isDestroyed()) return 'no';
    let r;
    try { r = await verify(win, message); } catch (e) { console.warn('[hello]', e.message); r = { hr: E_FAIL }; }
    if (r.hr < 0) {
      console.warn('[hello] the question failed:', hex(r.hr));
      // Hello is set up but did not work: closed. Hello never answered at all: the person must not lose their passwords.
      return can === 'yes' ? 'no' : 'none';
    }
    if (r.status === COMPLETED && r.value === YES) return 'ok';
    return r.status === COMPLETED && nothing(r.value) ? 'none' : 'no';
  } finally { asking = false; }
}

const CF_UNICODETEXT = 13, GMEM_MOVEABLE = 2, HWND_MESSAGE = -3;
// A zero under these names keeps the copy out of Win+V and away from the person's other devices.
// https://learn.microsoft.com/windows/win32/dataxchg/clipboard-formats#cloud-clipboard-and-clipboard-history-formats
const PRIVATE = ['ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard'];

const clip = once((koffi) => {
  const user32 = koffi.load('user32.dll'), kernel32 = koffi.load('kernel32.dll');
  return {
    seq: user32.func('uint32_t __stdcall GetClipboardSequenceNumber()'),
    open: user32.func('int __stdcall OpenClipboard(void *owner)'),
    empty: user32.func('int __stdcall EmptyClipboard()'),
    set: user32.func('void * __stdcall SetClipboardData(uint32_t format, void *data)'),
    close: user32.func('int __stdcall CloseClipboard()'),
    format: user32.func('uint32_t __stdcall RegisterClipboardFormatW(const char16_t *name)'),
    window: user32.func('void * __stdcall CreateWindowExW(uint32_t ex, const char16_t *kind, const char16_t *title, uint32_t style, int x, int y, int w, int h, intptr_t parent, void *menu, void *module, void *param)'),
    destroy: user32.func('int __stdcall DestroyWindow(void *window)'),
    alloc: kernel32.func('void * __stdcall GlobalAlloc(uint32_t flags, size_t size)'),
    lock: kernel32.func('void * __stdcall GlobalLock(void *data)'),
    unlock: kernel32.func('int __stdcall GlobalUnlock(void *data)'),
    free: kernel32.func('void * __stdcall GlobalFree(void *data)'),
    copy: kernel32.func('void __stdcall RtlMoveMemory(void *to, const void *from, size_t size)'),
    sleep: kernel32.func('void __stdcall Sleep(uint32_t ms)')
  };
});

function put(c, format, bytes) {
  const data = format && c.alloc(GMEM_MOVEABLE, bytes.length);
  if (!data) return false;
  const at = c.lock(data);
  if (at) {
    c.copy(at, bytes, bytes.length);
    c.unlock(data);
    if (c.set(format, data)) return true; // from here on it belongs to Windows
  }
  c.free(data);
  return false;
}

// Puts a password on the clipboard. false: it did not work, the caller copies it the usual way.
function copySecret(text) {
  const c = clip();
  if (!c || !text) return false;
  let owner = null, open = false;
  try {
    // The clipboard needs an owner window; an invisible one, for this moment only.
    owner = c.window(0, 'STATIC', null, 0, 0, 0, 0, 0, HWND_MESSAGE, null, null, null);
    if (!owner) return false;
    // Another program may be reading the clipboard right now: it needs a few milliseconds.
    for (let i = 0; i < 5 && !open; i++) { if (i) c.sleep(5); open = !!c.open(owner); }
    if (!open || !c.empty()) return false;
    // The marks go first: the password is never there without them.
    return PRIVATE.every((name) => put(c, c.format(name), Buffer.alloc(4))) && put(c, CF_UNICODETEXT, Buffer.from(text + '\0', 'utf16le'));
  } catch (e) {
    console.warn('[hello] the copy failed:', e.message);
    return false;
  } finally {
    if (open) c.close();
    if (owner) c.destroy(owner);
  }
}

// Grows with every change of the clipboard: tells whether something else was copied since. 0: unknown.
function clipboardSeq() {
  const c = clip();
  return c ? c.seq() : 0;
}

module.exports = { available, ask, copySecret, clipboardSeq, raw: { check, verify, hex } }; // raw: for scripts/try-hello.js
