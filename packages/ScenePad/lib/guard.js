/**
 * iPad からの操作を実行してよいかの判定 (Live へ送る前の関所)。
 *
 * 守りたいこと: 切断中・Wi-Fi の詰まりで溜まった操作が、後から届いて鳴らないこと。
 * - syncId: 接続・再同期のたびにサーバーが発行する。古い同期のまま届いた要求は捨てる
 * - pressedAt: 押した時刻をサーバーの時計で表したもの (iPad は「最後に受け取ったサーバー時刻 +
 *   受け取ってからの経過」で計算する)。サーバーの時計で maxAgeMs より古ければ捨てる
 * - id: 同じ要求を 2 度実行しない
 */

const MAX_AGE_MS = 2000;
const SEEN_KEEP_MS = 60 * 1000;

class Guard {
    constructor({ maxAgeMs = MAX_AGE_MS, now = () => Date.now() } = {}) {
        this.maxAgeMs = maxAgeMs;
        this.now = now;
        this.seen = new Map(); // id -> 受け取った時刻
    }

    /**
     * @param {object} req - { id, syncId, pressedAt }
     * @param {object} ctx - { syncId: 現在の同期 ID, liveOk: Live が応答しているか }
     * @returns {{ ok: true } | { ok: false, reason: string }}
     */
    check(req, ctx) {
        const now = this.now();
        this._prune(now);
        if (!req || typeof req.id !== 'string' || req.id === '') return { ok: false, reason: '不正な要求' };
        if (this.seen.has(req.id)) return { ok: false, reason: '受付済み' };
        // 判定の前に覚える (拒否した要求を後から送り直されても通さない)
        this.seen.set(req.id, now);
        if (!ctx.syncId || req.syncId !== ctx.syncId) return { ok: false, reason: '同期が古い' };
        if (typeof req.pressedAt !== 'number' || !Number.isFinite(req.pressedAt)) return { ok: false, reason: '不正な要求' };
        if (now - req.pressedAt > this.maxAgeMs) return { ok: false, reason: '時間切れ' };
        if (!ctx.liveOk) return { ok: false, reason: 'Live 応答なし' };
        return { ok: true };
    }

    _prune(now) {
        for (const [id, at] of this.seen) {
            if (now - at > SEEN_KEEP_MS) this.seen.delete(id);
        }
    }
}

module.exports = { Guard, MAX_AGE_MS };
