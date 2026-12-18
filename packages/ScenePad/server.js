/**
 * ScenePad: iPad から Live のシーンを起動・停止する画面のサーバー。
 * 設計: docs/261218-2350_scenepad-design.md
 *
 * iPad --HTTP/Socket.IO--> このサーバー --OSC 127.0.0.1:11000--> AbletonOSC --> Live
 * iPad から AbletonOSC へ直接は送らない (AbletonOSC の通知先が iPad に移り、他のツールが止まるため)。
 */
const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const { loadConfig, getPackageConfig } = require('../shared-utils/configLoader');
const { Live } = require('../LtcSender/lib/live');
const { Monitor } = require('./lib/monitor');
const { Guard } = require('./lib/guard');
const { Auth, isLoopback } = require('./lib/auth');
const { findBgmTrack } = require('./lib/scenes');

// ======= 設定 =======
const configPath = path.join(__dirname, '..', '..', 'config.json');
const config = loadConfig(configPath);
const pkgConfig = getPackageConfig(config, 'ScenePad');

const HTTP_PORT = Number(process.env.PORT || pkgConfig.httpPort || 3003);
const HTTP_HOST = config.global?.httpHost ?? '0.0.0.0';
const ABLETON_OSC_HOST = config.global?.abletonHost ?? '127.0.0.1';
const ABLETON_OSC_PORT = Number(process.env.ABLETON_PORT || config.global?.abletonPort || 11000);
// osc-router が AbletonOSC からの返信を複製転送してくるポート
const NODE_OSC_PORT = Number(process.env.OSC_PORT || pkgConfig.oscPort || 11006);
const OSC_TIMEOUT = pkgConfig.oscTimeout ?? 1000;
// 再生中の表示と「BGM 停止」に使うトラック名。空ならシーンの起動と全停止だけ
const BGM_TRACK = typeof pkgConfig.bgmTrack === 'string' ? pkgConfig.bgmTrack.trim() : '';
const TOKEN_FILE = path.join(__dirname, '.token');
// ====================

const live = new Live({ host: ABLETON_OSC_HOST, port: ABLETON_OSC_PORT, listenPort: NODE_OSC_PORT, timeout: OSC_TIMEOUT });
live.on('error', (err) => console.error('[OSC] エラー:', err.message));
live.start();

const monitor = new Monitor({ live, bgmTrackName: BGM_TRACK });
monitor.on('error', (err) => console.error('[Monitor] エラー:', err.message));

const guard = new Guard();
const auth = new Auth(TOKEN_FILE);

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ---- 登録 ----

const remoteAddr = (req) => req.socket.remoteAddress;

// PC 以外からのアクセスは記録する (トークンは伏せる)。登録がうまくいかない時の切り分け用
app.use((req, res, next) => {
    if (!isLoopback(remoteAddr(req)) && !req.path.startsWith('/socket.io')) {
        const url = req.originalUrl.replace(/k=[0-9a-f]+/i, 'k=<token>').replace(/\/r\/[^/?]+/, '/r/<token>');
        console.log(`[ScenePad] アクセス: ${remoteAddr(req)} ${req.method} ${url} | ${req.headers['user-agent'] || ''}`);
    }
    // 転送や「未登録」の画面をキャッシュさせない
    res.setHeader('Cache-Control', 'no-store');
    next();
});

// QR の `/r/<トークン>` で開いたら Cookie を設定し、トークンを外した URL へ移る。
// トークンはクエリ (`?k=`) ではなくパスに入れる。iPad (iPadOS 27 の Chrome) でカメラから開くと
// クエリが丸ごと落ちて届いたため (2026-12-19 実測)。`?k=` も受け付けは残す
app.get('/r/:token', (req, res) => {
    if (auth.matches(req.params.token)) {
        res.setHeader('Set-Cookie', auth.setCookieHeader());
        console.log(`[ScenePad] 登録: ${remoteAddr(req)}`);
    } else {
        console.log(`[ScenePad] 登録失敗 (QR が古い): ${remoteAddr(req)}`);
    }
    res.redirect(302, '/');
});
app.use((req, res, next) => {
    if (typeof req.query.k === 'string') {
        if (auth.matches(req.query.k)) {
            res.setHeader('Set-Cookie', auth.setCookieHeader());
            console.log(`[ScenePad] 登録: ${remoteAddr(req)}`);
        } else {
            console.log(`[ScenePad] 登録失敗 (QR が古い): ${remoteAddr(req)}`);
        }
        return res.redirect(302, '/');
    }
    next();
});

// ペアリング画面とトークンの作り直しは PC 自身からだけ
app.get('/pair', async (req, res) => {
    if (!isLoopback(remoteAddr(req))) return res.status(403).send('');
    const items = [];
    for (const [ifname, addrs] of Object.entries(os.networkInterfaces())) {
        for (const a of addrs || []) {
            if (a.family !== 'IPv4' || a.internal) continue;
            const url = `http://${a.address}:${HTTP_PORT}/r/${auth.token}`;
            items.push({ ifname, address: a.address, qr: await QRCode.toDataURL(url, { margin: 1, width: 240 }) });
        }
    }
    res.type('html').send(pairPage(items));
});

app.post('/pair/regenerate', (req, res) => {
    if (!isLoopback(remoteAddr(req))) return res.status(403).send('');
    auth.regenerate();
    // 古いトークンでつながっている iPad を切る
    io.disconnectSockets(true);
    console.log('[ScenePad] トークンを作り直しました');
    res.redirect(303, '/pair');
});

// manifest とアイコンは登録前でも返す (ホーム画面に追加する時に読まれる)
app.get('/manifest.json', (req, res) => res.sendFile(path.join(__dirname, 'public', 'manifest.json')));
app.get('/icon.svg', (req, res) => res.sendFile(path.join(__dirname, 'public', 'icon.svg')));
app.get('/apple-touch-icon.png', (req, res) => res.sendFile(path.join(__dirname, 'public', 'apple-touch-icon.png')));

// それ以外は登録済み (Cookie) か PC 自身だけ
app.use((req, res, next) => {
    if (isLoopback(remoteAddr(req)) || auth.fromCookieHeader(req.headers.cookie)) return next();
    console.log(`[ScenePad] 未登録のアクセス: ${remoteAddr(req)} ${req.path} (Cookie ${req.headers.cookie ? 'あり' : 'なし'})`);
    res.status(401).type('html').send(unregisteredPage());
});
app.use(express.static(path.join(__dirname, 'public')));

// ---- Socket.IO ----

io.use((socket, next) => {
    const addr = socket.handshake.address;
    if (isLoopback(addr) || auth.fromCookieHeader(socket.handshake.headers.cookie)) return next();
    next(new Error('未登録'));
});

let syncCounter = 0;
const newSyncId = () => `${Date.now().toString(36)}-${(++syncCounter).toString(36)}`;

monitor.on('state', (state) => io.emit('state', state));

io.on('connection', (socket) => {
    console.log(`[ScenePad] 接続: ${socket.handshake.address} (${socket.id})`);

    // 同期: 新しい同期 ID と今の状態を返す。iPad は復帰のたびに呼ぶ
    socket.on('hello', (_payload, ack) => {
        if (typeof ack !== 'function') return;
        socket.data.syncId = newSyncId();
        ack({ syncId: socket.data.syncId, state: monitor.publicState() });
    });

    socket.on('op', async (req, ack) => {
        if (typeof ack !== 'function') return;
        const verdict = guard.check(req, { syncId: socket.data.syncId, liveOk: monitor.liveOk });
        if (!verdict.ok) {
            console.log(`[ScenePad] 拒否 ${req?.type ?? '?'}: ${verdict.reason}`);
            return ack({ ok: false, reason: verdict.reason });
        }
        try {
            const result = await runOp(req);
            console.log(`[ScenePad] ${req.type}: ${result.ok ? '送信' : '拒否 ' + result.reason}`);
            ack(result);
        } catch (err) {
            console.error(`[ScenePad] ${req.type} に失敗しました:`, err.message);
            ack({ ok: false, reason: '失敗' });
        }
    });

    socket.on('disconnect', () => console.log(`[ScenePad] 切断: ${socket.id}`));
});

/**
 * 操作を Live へ送る。送る直前に、iPad が見ていたものと Live の今が一致するか確かめる
 */
async function runOp(req) {
    if (req.type === 'fire') {
        const index = req.scene?.index;
        if (!Number.isInteger(index) || index < 0) return { ok: false, reason: '不正な要求' };
        const got = await live.query('/live/scene/get/name', index);
        const name = got ? String(got[0] ?? '').trim() : null;
        if (name === null) return { ok: false, reason: 'Live 応答なし' };
        if (name !== req.scene.name) {
            monitor.refreshNow().catch(() => {});
            return { ok: false, reason: '一覧が変わりました' };
        }
        await live.send('/live/scene/fire', index);
        return { ok: true };
    }
    if (req.type === 'stopBgm') {
        if (!BGM_TRACK) return { ok: false, reason: 'BGM トラック未設定' };
        const tracks = await live.query('/live/song/get/track_names');
        if (!tracks) return { ok: false, reason: 'Live 応答なし' };
        const { count, index } = findBgmTrack(tracks.map(String), BGM_TRACK);
        if (index === null) return { ok: false, reason: count === 0 ? 'BGM トラックなし' : 'BGM トラックが複数' };
        await live.send('/live/track/stop_all_clips', index);
        return { ok: true };
    }
    if (req.type === 'stopAll') {
        // 引数 0 = Song.stop_all_clips(Quantized=False)。クオンタイズを待たずに止める
        await live.send('/live/song/stop_all_clips', 0);
        return { ok: true };
    }
    return { ok: false, reason: '不正な要求' };
}

// ---- 画面 (登録前・ペアリング) ----

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const BASE_STYLE = `body{margin:0;background:#1f242a;color:#e9e7e1;font-family:"Hiragino Sans","Yu Gothic UI","Meiryo",system-ui,sans-serif}
main{padding:24px;max-width:960px;margin:0 auto}h1{font-size:20px;font-weight:600}
.grid{display:flex;flex-wrap:wrap;gap:20px}.card{background:#2a3038;border-radius:12px;padding:14px;text-align:center}
.card img{display:block;background:#fff;border-radius:6px}.if{color:#8f969e;font-size:13px;margin-top:8px}.ip{font-size:16px}
button{font:inherit;background:transparent;color:#e9e7e1;border:1.5px solid #d9534f;border-radius:8px;padding:8px 14px;cursor:pointer}`;

function pairPage(items) {
    const cards = items.map((i) => `<div class="card"><img src="${i.qr}" width="240" height="240" alt="">
        <div class="ip">${esc(i.address)}:${HTTP_PORT}</div><div class="if">${esc(i.ifname)}</div></div>`).join('');
    return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>ScenePad 登録</title>
<style>${BASE_STYLE}</style></head><body><main><h1>ScenePad 登録</h1>
<div class="grid">${cards || '<p>IPv4 のネットワークがありません</p>'}</div>
<form method="post" action="/pair/regenerate" style="margin-top:28px"
 onsubmit="return confirm('登録済みの iPad はすべて登録し直しになります')"><button>QR を作り直す</button></form>
</main></body></html>`;
}

function unregisteredPage() {
    return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>ScenePad</title>
<style>${BASE_STYLE} main{display:grid;place-items:center;min-height:80vh;font-size:18px}</style></head>
<body><main>未登録</main></body></html>`;
}

// ---- 起動 ----

monitor.start();

server.listen(HTTP_PORT, HTTP_HOST, () => {
    console.log(`[ScenePad] http://localhost:${HTTP_PORT} で起動しました (登録用 QR: http://localhost:${HTTP_PORT}/pair)`);
    console.log(`[ScenePad] AbletonOSC (${ABLETON_OSC_HOST}:${ABLETON_OSC_PORT}) へ送信、返信は ${NODE_OSC_PORT} で受信。BGM トラック: ${BGM_TRACK || 'なし'}`);
}).on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `[ScenePad] ポート ${HTTP_PORT} は使用中です` : `[ScenePad] 起動に失敗しました: ${err.message}`);
    process.exit(1);
});

const shutdown = () => {
    monitor.stop();
    live.close();
    process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
