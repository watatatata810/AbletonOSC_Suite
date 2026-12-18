/**
 * Live なしで ScenePad を試すための AbletonOSC の代わり。
 * 127.0.0.1:<port> で OSC を受け、返信を <reply-port> へ送る (osc-router を通さず ScenePad へ直接)。
 *
 *   node scripts/fake-ableton.js [--port 11000] [--reply-port 11006] [--quant 0]
 *
 * シーンを fire すると、BGM トラックが 0.5 秒「起動待ち」になってから再生に移る。
 * 標準入力に `q` + Enter で応答を止め (Live が止まった状態)、もう一度で再開する。
 */
const { Client, Server } = require('node-osc');

const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : def;
};
const PORT = Number(arg('port', 11000));
const REPLY_PORT = Number(arg('reply-port', 11006));

const scenes = ['客入れ BGM 1', '客入れ BGM 2', '開演前アナウンス', '--第 1 部', 'オープニング', '登壇 SE', '転換 1', 'VTR 明け', '',
    '--第 2 部', '転換 2', '表彰 BGM', 'エンディング', '客出し BGM', '閉演アナウンス'];
const tracks = ['BGM', 'SE', 'LTC'];
const BGM = 0;
let quant = Number(arg('quant', 0));
let playing = 0;
let fired = -1;
let mute = false;

const server = new Server(PORT, '127.0.0.1');
const back = new Client('127.0.0.1', REPLY_PORT);
const reply = (address, ...args) => { if (!mute) back.send(address, ...args); };

const handlers = {
    '/live/song/get/num_scenes': () => reply('/live/song/get/num_scenes', scenes.length),
    '/live/scene/get/name': ([i]) => reply('/live/scene/get/name', i, scenes[i] ?? ''),
    '/live/song/get/track_names': () => reply('/live/song/get/track_names', ...tracks),
    '/live/song/get/clip_trigger_quantization': () => reply('/live/song/get/clip_trigger_quantization', quant),
    '/live/song/get/is_playing': () => reply('/live/song/get/is_playing', playing >= 0),
    '/live/track/get/playing_slot_index': ([t]) => reply('/live/track/get/playing_slot_index', t, t === BGM ? playing : -1),
    '/live/track/get/fired_slot_index': ([t]) => reply('/live/track/get/fired_slot_index', t, t === BGM ? fired : -1),
    '/live/scene/fire': ([i]) => {
        console.log(`[fake] scene fire ${i} (${scenes[i]})`);
        fired = i;
        setTimeout(() => { playing = i; fired = -1; }, 500);
    },
    '/live/track/stop_all_clips': ([t]) => {
        console.log(`[fake] track stop_all_clips ${t}`);
        if (t === BGM) { playing = -1; fired = -1; }
    },
    '/live/song/stop_all_clips': (args) => {
        console.log(`[fake] song stop_all_clips ${args.join(' ')}`);
        playing = -1; fired = -1;
    }
};

const onMessage = ([address, ...args]) => {
    if (mute) return;
    const h = handlers[address];
    if (h) h(args);
};
server.on('message', onMessage);
server.on('bundle', (b) => b.elements.forEach((el) => Array.isArray(el) && onMessage(el)));
server.on('listening', () => console.log(`[fake] 127.0.0.1:${PORT} で受信、返信は ${REPLY_PORT} へ。q + Enter で応答を止める/再開`));

process.stdin.on('data', (d) => {
    const s = d.toString().trim();
    if (s === 'q') { mute = !mute; console.log(mute ? '[fake] 応答を止めました' : '[fake] 応答を再開しました'); }
    if (s.startsWith('quant ')) { quant = Number(s.split(' ')[1]); console.log(`[fake] quant = ${quant}`); }
});
