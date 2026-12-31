// Server 2 auth. cdn.hls.lol only returns real content records to clients that
// pass its "athenaxo" player validation; everyone else gets decoy records
// (code:4 / code:7 → the 64s "disable your VPN" clip). Flow, reverse-engineered
// from vidora.ac's player bundle:
//   1. POST /content/athenaxo/challenge {"c":"a"}    -> {seed, tok, diff, mode, exp}
//   2. brute-force a nonce for seed (their wasm, ~2^diff hashes, ~0.2s typical)
//   3. POST /content/athenaxo/report (not verified)  -> {ok:true}
//   4. POST /content/index, s = HMAC(key, "v2:a:<ts>:<n>")   -> {d: ciphertext}
//   5. d = AES-256-GCM(iv ‖ ct ‖ tag) with key = HMAC(key, "aphrodite-seal-v2|<ts>|<n>")
//      -> {sid, skey, exp, now}; sessions live 30 minutes
//   6. content record requests sign X-Az-* headers:
//      tag = HMAC(skey, "v2:<sid>:<path>:<ts>:<nonce>") — bound to the exact path
// `key` is extracted from vidora's player bundle; it rotates when they redeploy
// (symptom: index answers 403 {"code":"axv"}), so provisioning failures must
// surface as "Server 2 down", never crash the request.
import { createHmac, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const CDN = 'https://cdn.hls.lol';
const PLAYER_KEY = Buffer.from('6d32265dd74659afeaecf9772cac23138d1ef645ef0040e6a9c6d5b934e4df9f', 'hex');
const HDRS = {
    'Content-Type': 'application/json',
    'Origin': 'https://vidora.ac',
    'Referer': 'https://vidora.ac/',
    'Accept': '*/*',
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const hmac = (key, msg) => createHmac('sha256', key).update(msg).digest();

// Proof of work: vidora's own 20KB Rust wasm (custom hash, not SHA-256).
// Protocol from athenaxoWorker: a2() = seed/solution pointer, a0(diff, mode)
// arms it, a1(60) polls in ~60ms slices (1 = solved, 0/2 = still going); the
// solution is a big-endian 8-byte counter at the pointer.
export async function solvePoW(seedHex, diff, mode, budgetMs = 30000) {
    const { instance } = await WebAssembly.instantiate(
        readFileSync(new URL('./athenaxo.wasm', import.meta.url)),
        { env: { h0: () => performance.now() } },
    );
    const w = instance.exports;
    const ptr = w.a2();
    const mem = new Uint8Array(w.memory.buffer);
    for (let i = 0; i < seedHex.length; i += 2) mem[ptr + i / 2] = parseInt(seedHex.substring(i, i + 2), 16);
    w.a0(diff, mode);
    const t0 = performance.now();
    for (let i = 0; i < 500000; i++) {
        const st = w.a1(60);
        if (st === 1) {
            const view = new Uint8Array(w.memory.buffer); // memory may have grown
            let n = 0n;
            for (let p = 7; p >= 0; p--) n = (n << 8n) | BigInt(view[ptr + p]);
            return { nonce: n.toString(), ms: Math.round(performance.now() - t0) };
        }
        if (st !== 0 && st !== 2) throw new Error(`athenaxo: unexpected solver state ${st}`);
        if (performance.now() - t0 > budgetMs) throw new Error('athenaxo: solve timed out');
    }
    throw new Error('athenaxo: solver gave up');
}

export const indexSignature = (ts, n) => hmac(PLAYER_KEY, `v2:a:${ts}:${n}`).toString('hex');

export const sealFor = (ts, n) => hmac(PLAYER_KEY, `aphrodite-seal-v2|${ts}|${n}`);

export function decryptSession(dHex, ts, n) {
    const d = Buffer.from(dHex, 'hex');
    const gcm = createDecipheriv('aes-256-gcm', sealFor(ts, n), d.subarray(0, 12));
    gcm.setAuthTag(d.subarray(-16));
    return JSON.parse(Buffer.concat([gcm.update(d.subarray(12, -16)), gcm.final()]).toString());
}

export const azTag = (skeyHex, sid, path, ts, nonce) =>
    hmac(Buffer.from(skeyHex, 'hex'), `v2:${sid}:${path}:${ts}:${nonce}`).toString('hex');

async function provision() {
    // Native fetch, not axios: back/lib stays dependency-free so CI can run
    // the tests with no install step.
    const post = async (path, body) => {
        const r = await fetch(CDN + path, {
            method: 'POST', headers: HDRS, body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
        });
        const data = await r.json().catch(() => null);
        if (r.status !== 200) throw new Error(`vidora${path} -> ${r.status} ${JSON.stringify(data).slice(0, 120)}`);
        return data;
    };
    const ch = await post('/content/athenaxo/challenge', { c: 'a' });
    const { nonce, ms } = await solvePoW(ch.seed, ch.diff, ch.mode);
    await post('/content/athenaxo/report', { mode: ch.mode, diff: ch.diff, ms, solved: true });
    const ts = Math.floor(Date.now() / 1000);
    const n = randomBytes(8).toString('hex');
    const idx = await post('/content/index', {
        c: 'a', ts, n,
        s: indexSignature(ts, n),
        t: JSON.stringify({ seed: ch.seed, diff: ch.diff, mode: ch.mode, exp: ch.exp, tok: ch.tok, nonce, ms }),
        e: '',
    });
    return decryptSession(idx.d, ts, n);
}

// One session per 30 minutes, shared across concurrent requests.
let session = null;
let inflight = null;

// X-Az-* headers for a content path, provisioning (and caching) a session first.
export async function azHeaders(path) {
    const now = Math.floor(Date.now() / 1000);
    if (!session || session.exp - 120 <= now) {
        inflight ??= provision().then(s => { session = s; }).finally(() => { inflight = null; });
        await inflight;
    }
    const ts = Math.floor(Date.now() / 1000);
    const nonce = randomBytes(8).toString('hex');
    return {
        'X-Az-Id': session.sid,
        'X-Az-Ts': String(ts),
        'X-Az-Nonce': nonce,
        'X-Az-Tag': azTag(session.skey, session.sid, path, ts, nonce),
    };
}