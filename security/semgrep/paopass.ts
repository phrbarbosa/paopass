// Regression fixtures for security/semgrep/paopass.yml (run: semgrep --test security/semgrep).
// Never imported; not part of any build.
declare const el: HTMLElement, db: D1Database, x: string, w: Window;

// ruleid: paopass.no-html-sinks
el.innerHTML = x;
// ok: paopass.no-html-sinks
el.textContent = x;

// ruleid: paopass.no-math-random
const r = Math.random();
// ok: paopass.no-math-random
crypto.getRandomValues(new Uint8Array(16));

// ruleid: paopass.d1-no-interpolated-sql
db.prepare(`SELECT * FROM items WHERE id = ${x}`);
// ok: paopass.d1-no-interpolated-sql
db.prepare("SELECT * FROM items WHERE id = ?").bind(x);

// ruleid: paopass.postmessage-wildcard
w.postMessage({ r }, "*");
// ok: paopass.postmessage-wildcard
w.postMessage({ r }, "https://pass.example.com");

// ruleid: paopass.no-eval
eval(x);

async function f() {
  // ruleid: paopass.no-weak-hash
  await crypto.subtle.digest("SHA-1", new Uint8Array(1));
  // ok: paopass.no-weak-hash
  await crypto.subtle.digest("SHA-256", new Uint8Array(1));
}

async function sha1Hex() {
  // ok: paopass.no-weak-hash
  await crypto.subtle.digest("SHA-1", new Uint8Array(1));
}
export { f, sha1Hex };
