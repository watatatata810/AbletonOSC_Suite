const test = require('node:test');
const assert = require('node:assert/strict');
const { Guard } = require('../lib/guard');

const make = (start = 100000) => {
    let t = start;
    const g = new Guard({ now: () => t });
    return { g, advance: (ms) => { t += ms; }, now: () => t };
};
const ctx = { syncId: 'S1', liveOk: true };

test('同期 ID が一致し、2 秒以内に押した要求は通る', () => {
    const { g, now } = make();
    assert.deepEqual(g.check({ id: 'a', syncId: 'S1', pressedAt: now() - 300 }, ctx), { ok: true });
});

test('古い同期 ID の要求は捨てる (再接続後に溜まった送信が届いた場合)', () => {
    const { g, now } = make();
    assert.equal(g.check({ id: 'a', syncId: 'S0', pressedAt: now() }, ctx).reason, '同期が古い');
});

test('押してから 2 秒を超えた要求は捨てる (Wi-Fi の詰まり)', () => {
    const { g, now } = make();
    assert.equal(g.check({ id: 'a', syncId: 'S1', pressedAt: now() - 2001 }, ctx).reason, '時間切れ');
    assert.equal(g.check({ id: 'b', syncId: 'S1', pressedAt: now() - 2000 }, ctx).ok, true);
});

test('同じ要求 ID は 2 度実行しない。拒否した ID も覚える', () => {
    const { g, now } = make();
    assert.equal(g.check({ id: 'a', syncId: 'S1', pressedAt: now() }, ctx).ok, true);
    assert.equal(g.check({ id: 'a', syncId: 'S1', pressedAt: now() }, ctx).reason, '受付済み');
    assert.equal(g.check({ id: 'b', syncId: 'S0', pressedAt: now() }, ctx).ok, false);
    assert.equal(g.check({ id: 'b', syncId: 'S1', pressedAt: now() }, ctx).reason, '受付済み');
});

test('Live が応答していない時は拒否する', () => {
    const { g, now } = make();
    assert.equal(g.check({ id: 'a', syncId: 'S1', pressedAt: now() }, { syncId: 'S1', liveOk: false }).reason, 'Live 応答なし');
});

test('同期前 (サーバー側の同期 ID が無い) は拒否する', () => {
    const { g, now } = make();
    assert.equal(g.check({ id: 'a', syncId: undefined, pressedAt: now() }, { syncId: undefined, liveOk: true }).ok, false);
});

test('ID や時刻が無い要求は拒否する', () => {
    const { g, now } = make();
    assert.equal(g.check({ syncId: 'S1', pressedAt: now() }, ctx).ok, false);
    assert.equal(g.check({ id: 'x', syncId: 'S1' }, ctx).ok, false);
    assert.equal(g.check(null, ctx).ok, false);
});

test('覚えた ID は 1 分で忘れる', () => {
    const { g, advance, now } = make();
    g.check({ id: 'a', syncId: 'S1', pressedAt: now() }, ctx);
    advance(61000);
    assert.equal(g.check({ id: 'a', syncId: 'S1', pressedAt: now() }, ctx).ok, true);
});
