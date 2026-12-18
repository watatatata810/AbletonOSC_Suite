/**
 * 同じ Wi-Fi にいる別の端末 (MonitorMix 用のスマホなど) から操作されないための登録。
 * HTTP なので暗号化は無い。目的は「誤操作の防止」まで。
 *
 * - トークンは初回に作り `.token` に保存する (git 管理外)
 * - QR の `/?k=<トークン>` で開くと Cookie を設定する。以後は Cookie で確かめる
 * - ペアリング画面とトークンの作り直しは、PC 自身 (ループバック) からだけ受け付ける
 */
const crypto = require('crypto');
const fs = require('fs');
const cookie = require('cookie');

const COOKIE_NAME = 'scenepad';
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60; // 1 年 (秒)

const isLoopback = (addr) => {
    if (!addr) return false;
    const a = String(addr).replace(/^::ffff:/, '');
    return a === '127.0.0.1' || a === '::1';
};

class Auth {
    constructor(tokenFile) {
        this.tokenFile = tokenFile;
        this.token = this._load() || this.regenerate();
    }

    _load() {
        try {
            const t = fs.readFileSync(this.tokenFile, 'utf-8').trim();
            return /^[0-9a-f]{32}$/.test(t) ? t : null;
        } catch {
            return null;
        }
    }

    regenerate() {
        this.token = crypto.randomBytes(16).toString('hex');
        fs.writeFileSync(this.tokenFile, this.token + '\n', 'utf-8');
        return this.token;
    }

    /** 文字列の比較で時間差が出ないようにする */
    matches(value) {
        if (typeof value !== 'string' || value.length !== this.token.length) return false;
        return crypto.timingSafeEqual(Buffer.from(value), Buffer.from(this.token));
    }

    fromCookieHeader(header) {
        if (!header) return false;
        const parsed = cookie.parse(header);
        return this.matches(parsed[COOKIE_NAME]);
    }

    setCookieHeader() {
        return cookie.serialize(COOKIE_NAME, this.token, {
            httpOnly: true,
            // Strict だと、カメラなど別のアプリから開いた時の転送先で Cookie が送られず「未登録」になる
            sameSite: 'lax',
            path: '/',
            maxAge: COOKIE_MAX_AGE
        });
    }
}

module.exports = { Auth, isLoopback, COOKIE_NAME };
