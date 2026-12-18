/**
 * Live の状態を定期的に問い合わせ、iPad に送る状態を作る。
 *
 * - リスナー (start_listen) は使わない。Live の再起動・AbletonOSC の読み直しで消えても困らないように
 *   定期問い合わせにする。問い合わせは PC 内 (127.0.0.1) で完結し、卓のネットワークには流れない
 * - stop_listen は送らない (AbletonOSC のリスナーは全パッケージ共通のため)
 * - 速い周期: BGM トラックの再生・起動待ちのスロット (Live が生きているかの確認も兼ねる)
 * - 遅い周期: シーン名・トラック名・クオンタイズ
 */
const EventEmitter = require('events');
const { visibleScenes, findBgmTrack, quantName } = require('./scenes');

class Monitor extends EventEmitter {
    /**
     * @param {object} opts
     * @param {import('../../LtcSender/lib/live').Live} opts.live
     * @param {string} opts.bgmTrackName - 空なら BGM トラックを使わない (シーンの起動と全停止だけ)
     * @param {number} [opts.fastMs=250]
     * @param {number} [opts.slowMs=5000]
     * @param {number} [opts.liveTimeoutMs=1500] - これより長く返信が無ければ「Live 応答なし」
     */
    constructor({ live, bgmTrackName, fastMs = 250, slowMs = 5000, liveTimeoutMs = 1500, now = () => Date.now() }) {
        super();
        this.live = live;
        this.bgmTrackName = bgmTrackName;
        this.fastMs = fastMs;
        this.slowMs = slowMs;
        this.liveTimeoutMs = liveTimeoutMs;
        this.now = now;

        this.sceneNames = [];
        this.trackNames = [];
        this.quant = null;
        this.playing = null; // BGM トラックの playing_slot_index (-1 = 停止)
        this.fired = null;   // fired_slot_index (-1 = なし、-2 = 停止待ち)
        this.lastOkAt = 0;
        this.structureReady = false;

        this.seq = 0;
        this._lastKey = '';
        this._timers = [];
        this._stopped = true;
    }

    get liveOk() {
        return this.structureReady && this.now() - this.lastOkAt <= this.liveTimeoutMs;
    }

    get bgm() {
        return findBgmTrack(this.trackNames, this.bgmTrackName);
    }

    start() {
        this._stopped = false;
        this._loop(() => this.refreshStructure(), this.slowMs);
        this._loop(() => this.pollFast(), this.fastMs);
    }

    stop() {
        this._stopped = true;
        this._timers.forEach(clearTimeout);
        this._timers = [];
    }

    /** 前の問い合わせが終わってから次を送る (重ねて送らない) */
    _loop(fn, ms) {
        const tick = async () => {
            if (this._stopped) return;
            try {
                await fn();
            } catch (err) {
                this.emit('error', err);
            }
            this._publishIfChanged();
            if (!this._stopped) this._timers.push(setTimeout(tick, ms));
        };
        tick();
    }

    async refreshStructure() {
        const n = await this.live.value('/live/song/get/num_scenes');
        if (!Number.isInteger(n)) return;
        const names = await Promise.all(
            Array.from({ length: n }, (_, i) => this.live.value('/live/scene/get/name', [i], null))
        );
        const tracks = await this.live.query('/live/song/get/track_names');
        const quant = await this.live.value('/live/song/get/clip_trigger_quantization');
        if (names.some((x) => x === null) || !tracks) return; // 取りこぼしがあれば前の値のまま
        this.sceneNames = names;
        this.trackNames = tracks.map(String);
        this.quant = Number.isInteger(quant) ? quant : this.quant;
        this.structureReady = true;
        this.lastOkAt = this.now();
    }

    async pollFast() {
        const { index } = this.bgm;
        if (index === null) {
            // BGM トラックが無くても、Live が生きているかは確かめる
            const got = await this.live.query('/live/song/get/is_playing');
            if (got) this.lastOkAt = this.now();
            this.playing = null;
            this.fired = null;
            return;
        }
        const [p, f] = await this.live.queryBundle([
            ['/live/track/get/playing_slot_index', index],
            ['/live/track/get/fired_slot_index', index]
        ]);
        if (p && f) {
            this.lastOkAt = this.now();
            this.playing = p[0];
            this.fired = f[0];
        }
    }

    /** iPad に送る状態 (時刻・連番は除く。変化の判定に使う) */
    snapshot() {
        const bgm = this.bgm;
        return {
            liveOk: this.liveOk,
            scenes: visibleScenes(this.sceneNames),
            bgm: {
                enabled: Boolean(this.bgmTrackName), // 設定が空なら BGM トラックの表示・停止を使わない
                name: this.bgmTrackName,
                count: bgm.count,
                playing: bgm.index !== null && Number.isInteger(this.playing) && this.playing >= 0 ? this.playing : null,
                fired: bgm.index !== null && Number.isInteger(this.fired) && this.fired >= 0 ? this.fired : null,
                stopping: bgm.index !== null && this.fired === -2
            },
            quant: quantName(this.quant)
        };
    }

    /** 状態に連番とサーバー時刻を付けたもの */
    publicState() {
        return { ...this.snapshot(), seq: this.seq, serverTime: this.now() };
    }

    _publishIfChanged() {
        const key = JSON.stringify(this.snapshot());
        if (key === this._lastKey) return;
        this._lastKey = key;
        this.seq += 1;
        this.emit('state', this.publicState());
    }

    /** 状態を今すぐ取り直して返す (操作の直後・iPad の再同期で使う) */
    async refreshNow() {
        await this.refreshStructure();
        await this.pollFast();
        this._publishIfChanged();
        return this.publicState();
    }
}

module.exports = { Monitor };
