import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexSignature, sealFor, decryptSession, azTag, solvePoW } from '../lib/vidora.js';

// Known answers from a live vidora.ac player session captured 2026-12-31:
// index request signature, seal key, AES-GCM session blob, and X-Az tag.
const TS = 1798704494;
const N = '2d7f66fed3da9ad5';
const D_BLOB = '09c901ceb3713aba75fbacfca9cd1d5bd55cf8d28e993f8ee81021383742d4e377a7013f545779886930d97f89d92376907f9a4adbef10c8b9c0a2b9d4c35626de020ec51f23cd8558e0c7db559eacf2c20d2dc9da37a3ed4357d5dbd8d43a94e3f7303f779f4896deb5fd4826dfcd7a2387a19c41067d022757311bfc30d1167fd1fe1e5a61fa0188a673827b1e5276fb18455749428f01dabb759a9b81f9af4967ed9ec1db0388e7a5faaf08ff1914919a';
const SID = 'b0eb6d78f4cc478ec3490d73b7ab2bfb';
const SKEY = '312bfbc3a99da9b5a5780b71f8a35c42cc8b0500775d2e49c46b5b70e0fd65ca';

test('index signature matches the captured request', () => {
    assert.equal(indexSignature(TS, N), 'dc9c3ce2e09377b3c7e96e7b580955f17086730a331027addafbf36b1cfaead9');
});

test('seal keys and decrypts the captured session blob', () => {
    assert.equal(sealFor(TS, N).toString('hex'), '16ddcb65af2f2e4fc792e55a392dda0d26ce718b49a761401349d22309b7dfa7');
    const sess = decryptSession(D_BLOB, TS, N);
    assert.equal(sess.sid, SID);
    assert.equal(sess.skey, SKEY);
    assert.equal(sess.exp - sess.now, 1800);
});

test('X-Az tag matches the captured signature', () => {
    assert.equal(
        azTag(SKEY, SID, '/content/movie/550', '1798704494', '46b04b15fcf1b8d6'),
        '411102e021aab72cdfec12b2b1d876cb6036d3da10a2fbab81f9801b66e05ab8',
    );
});

test('PoW solver reproduces the known nonce for a captured seed', async () => {
    const { nonce } = await solvePoW('0e9acdb5a33b5b59472f7aabec037401', 20, 0);
    assert.equal(nonce, '133156');
});