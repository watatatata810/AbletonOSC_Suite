const test = require('node:test');
const assert = require('node:assert/strict');
const { visibleScenes, findBgmTrack, quantName } = require('../lib/scenes');
const { Monitor } = require('../lib/monitor');

test('区切り (空・-- で始まる) のシーンは出さず、番号は Live の行番号のまま', () => {
    const got = visibleScenes(['客入れ', '', '--第 1 部', ' オープニング ', '  ']);
    assert.deepEqual(got, [
        { index: 0, no: 1, name: '客入れ' },
        { index: 3, no: 4, name: 'オープニング' }
    ]);
});

test('BGM トラックは名前の完全一致で、ちょうど 1 本の時だけ番号を返す', () => {
    assert.deepEqual(findBgmTrack(['SE', 'BGM', 'LTC'], 'BGM'), { count: 1, index: 1 });
    assert.deepEqual(findBgmTrack(['SE', 'BGM 2'], 'BGM'), { count: 0, index: null });
    assert.deepEqual(findBgmTrack(['BGM', 'BGM'], 'BGM'), { count: 2, index: null });
});

test('クオンタイズの番号を名前にする', () => {
    assert.equal(quantName(0), 'None');
    assert.equal(quantName(4), '1 Bar');
    assert.equal(quantName(99), null);
});

/** Live クラスの代わり (問い合わせに決まった値を返す) */
const fakeLive = (data) => ({
    async value(address, args = []) {
        const r = await this.query(address, ...args);
        return r ? r[0] : null;
    },
    async query(address, ...args) {
        if (data.dead) return null;
        if (address === '/live/song/get/num_scenes') return [data.scenes.length];
        if (address === '/live/scene/get/name') return [data.scenes[args[0]]];
        if (address === '/live/song/get/track_names') return data.tracks;
        if (address === '/live/song/get/clip_trigger_quantization') return [data.quant];
        if (address === '/live/song/get/is_playing') return [true];
        return null;
    },
    async queryBundle(reqs) {
        if (data.dead) return reqs.map(() => null);
        return reqs.map(([address]) => (address.endsWith('playing_slot_index') ? [data.playing] : [data.fired]));
    }
});

test('Monitor: BGM トラックの再生スロットから状態を作る', async () => {
    let t = 1000;
    const data = { scenes: ['A', '--', 'B'], tracks: ['SE', 'BGM'], quant: 4, playing: 2, fired: -1 };
    const m = new Monitor({ live: fakeLive(data), bgmTrackName: 'BGM', now: () => t });
    await m.refreshStructure();
    await m.pollFast();
    const s = m.snapshot();
    assert.equal(s.liveOk, true);
    assert.deepEqual(s.scenes.map((x) => x.name), ['A', 'B']);
    assert.deepEqual(s.bgm, { enabled: true, name: 'BGM', count: 1, playing: 2, fired: null, stopping: false });
    assert.equal(s.quant, '1 Bar');

    data.fired = -2; // 停止待ち
    await m.pollFast();
    assert.equal(m.snapshot().bgm.stopping, true);
});

test('Monitor: 返信が 1.5 秒無ければ Live 応答なし', async () => {
    let t = 1000;
    const data = { scenes: ['A'], tracks: ['BGM'], quant: 0, playing: -1, fired: -1 };
    const m = new Monitor({ live: fakeLive(data), bgmTrackName: 'BGM', now: () => t });
    await m.refreshStructure();
    await m.pollFast();
    assert.equal(m.liveOk, true);
    data.dead = true;
    t += 1000;
    await m.pollFast();
    assert.equal(m.liveOk, true);
    t += 600;
    await m.pollFast();
    assert.equal(m.liveOk, false);
});

test('Monitor: 状態が変わった時だけ連番を進めて送る', async () => {
    const t = 1000;
    const data = { scenes: ['A'], tracks: ['BGM'], quant: 0, playing: -1, fired: -1 };
    const m = new Monitor({ live: fakeLive(data), bgmTrackName: 'BGM', now: () => t });
    const sent = [];
    m.on('state', (s) => sent.push(s));
    await m.refreshNow();
    await m.refreshNow();
    assert.equal(sent.length, 1);
    data.playing = 0;
    await m.refreshNow();
    assert.equal(sent.length, 2);
    assert.equal(sent[1].seq, 2);
    assert.equal(sent[1].bgm.playing, 0);
});

test('Monitor: BGM トラックが無い時は再生状態を出さず、Live の生存は確かめる', async () => {
    const t = 1000;
    const data = { scenes: ['A'], tracks: ['SE'], quant: 0, playing: 0, fired: -1 };
    const m = new Monitor({ live: fakeLive(data), bgmTrackName: 'BGM', now: () => t });
    await m.refreshNow();
    const s = m.snapshot();
    assert.equal(s.bgm.count, 0);
    assert.equal(s.bgm.playing, null);
    assert.equal(s.liveOk, true);
});

test('Monitor: BGM トラックの設定が空なら enabled=false で、再生状態は出さない', async () => {
    const t = 1000;
    const data = { scenes: ['A'], tracks: ['A ch', 'B ch'], quant: 0, playing: 0, fired: -1 };
    const m = new Monitor({ live: fakeLive(data), bgmTrackName: '', now: () => t });
    await m.refreshNow();
    const s = m.snapshot();
    assert.equal(s.bgm.enabled, false);
    assert.equal(s.bgm.playing, null);
    assert.equal(s.liveOk, true);
});
