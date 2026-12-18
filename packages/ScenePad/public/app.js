/* ScenePad の画面 (iPad)。設計: docs/261218-2350_scenepad-design.md の 5・6 章 */
(() => {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const el = {
        pad: $('pad'), status: $('status'), conn: $('conn'), now: $('now'), warn: $('warn'),
        list: $('list'), go: $('go'), goName: $('goName'), result: $('result'),
        holds: [...document.querySelectorAll('.hold')], stops: document.querySelector('.stops')
    };

    // reconnection は Socket.IO に任せる。切断中の送信は volatile で捨てる
    const socket = io({ reconnectionDelay: 500, reconnectionDelayMax: 2000, timeout: 4000 });

    let syncId = null;
    let synced = false;
    let helloSeq = 0;     // 古い hello の返事を使わないための番号
    let state = null;
    let lastSeq = -1;
    const clock = { server: 0, perf: 0 }; // 最後に受け取ったサーバー時刻と、その時の performance.now()
    let selected = null;  // { index, no, name }
    let fired = false;    // GO を押した直後の緑表示
    let result = { text: '', cls: '' };
    let listKey = '';

    const serverNow = () => clock.server + (performance.now() - clock.perf);

    const randomId = () => {
        const a = new Uint32Array(4);
        crypto.getRandomValues(a); // randomUUID は HTTP (安全でない接続) では使えない
        return [...a].map((x) => x.toString(16).padStart(8, '0')).join('');
    };

    /** 接続の状態: ipad (iPad 切断) / sync (同期中) / live (Live 応答なし) / ok */
    const connState = () => {
        if (!socket.connected) return 'ipad';
        if (!synced || !state) return 'sync';
        if (!state.liveOk) return 'live';
        return 'ok';
    };
    const CONN = { ipad: ['iPad 切断', 'bad'], sync: ['同期中', 'wait'], live: ['Live 応答なし', 'bad'], ok: ['接続中', ''] };

    // ---- 同期 ----

    function resync() {
        synced = false;
        clearSelection();
        cancelHold();
        render();
        if (!socket.connected) {
            socket.connect();
            return; // connect イベントで改めて呼ばれる
        }
        const my = ++helloSeq;
        socket.timeout(3000).emit('hello', {}, (err, res) => {
            if (my !== helloSeq) return;
            if (err || !res || !res.state) {
                setTimeout(() => { if (my === helloSeq) resync(); }, 1000);
                return;
            }
            syncId = res.syncId;
            lastSeq = -1;
            applyState(res.state);
            synced = true;
            render();
        });
    }

    function applyState(s) {
        if (typeof s.seq === 'number' && s.seq < lastSeq) return; // 古い状態で新しい表示を上書きしない
        lastSeq = s.seq;
        state = s;
        clock.server = s.serverTime;
        clock.perf = performance.now();
        // 選んでいたシーンが一覧から消えた・名前が変わったら選択を外す
        if (selected && !s.scenes.some((x) => x.index === selected.index && x.name === selected.name)) clearSelection();
    }

    socket.on('connect', resync);
    socket.on('disconnect', () => { synced = false; clearSelection(); cancelHold(); render(); });
    socket.on('connect_error', () => render());
    socket.on('state', (s) => {
        if (!synced) return;
        applyState(s);
        render();
    });

    // 隠れたら操作途中のものを消し、出てきたら取り直す
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            synced = false;
            clearSelection();
            cancelHold();
            render();
        } else {
            resync();
        }
    });
    window.addEventListener('pageshow', (e) => { if (e.persisted) resync(); });

    // ---- 操作 ----

    function clearSelection() {
        selected = null;
    }

    function sendOp(type, extra, label) {
        if (connState() !== 'ok') return;
        const req = { id: randomId(), syncId, pressedAt: serverNow(), type, ...extra };
        result = { text: '送信中', cls: '' };
        render();
        socket.volatile.timeout(2000).emit('op', req, (err, res) => {
            if (err) result = { text: '結果不明', cls: 'ng' }; // 送り直さない
            else if (res && res.ok) result = { text: `送信済み ${label}`, cls: 'ok' };
            else result = { text: `拒否: ${(res && res.reason) || '不明'}`, cls: 'ng' };
            fired = false;
            render();
        });
    }

    el.list.addEventListener('click', (e) => {
        const b = e.target.closest('.scene');
        if (!b || connState() !== 'ok') return;
        const index = Number(b.dataset.index);
        const scene = state.scenes.find((s) => s.index === index);
        if (!scene) return;
        selected = selected && selected.index === index ? null : { ...scene };
        fired = false;
        render();
    });

    el.go.addEventListener('click', () => {
        if (!selected || connState() !== 'ok') return;
        const s = selected;
        selected = null; // 連打で同じ曲を出し直さない
        fired = true;
        sendOp('fire', { scene: { index: s.index, name: s.name } }, `${s.no} ${s.name}`);
    });

    // 長押し: 500ms 以上押して、同じボタンの上で離した時に 1 回だけ実行する
    let hold = null; // { btn, t0, timer, pointerId }
    function cancelHold() {
        if (!hold) return;
        hold.btn.classList.remove('pressing', 'armed');
        clearTimeout(hold.timer);
        hold = null;
    }
    for (const btn of el.holds) {
        btn.addEventListener('pointerdown', (e) => {
            if (btn.disabled || hold || !e.isPrimary) return;
            try { btn.setPointerCapture(e.pointerId); } catch { /* 捕捉できなくても pointermove の範囲判定で足りる */ }
            btn.classList.add('pressing');
            hold = { btn, t0: performance.now(), pointerId: e.pointerId, timer: setTimeout(() => btn.classList.add('armed'), 500) };
        });
        btn.addEventListener('pointermove', (e) => {
            if (!hold || hold.btn !== btn) return;
            const r = btn.getBoundingClientRect();
            if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) cancelHold();
        });
        btn.addEventListener('pointerup', () => {
            if (!hold || hold.btn !== btn) return;
            const long = performance.now() - hold.t0 >= 500;
            cancelHold();
            if (!long || btn.disabled) return;
            const type = btn.dataset.hold;
            sendOp(type, {}, type === 'stopAll' ? '全停止' : 'BGM 停止');
        });
        btn.addEventListener('pointercancel', cancelHold);
        btn.addEventListener('lostpointercapture', () => { if (hold && hold.btn === btn) cancelHold(); });
        btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    window.addEventListener('blur', cancelHold);

    // ---- 表示 ----

    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    function render() {
        const c = connState();
        const ok = c === 'ok';
        const [label, cls] = CONN[c];
        el.conn.textContent = label;
        el.status.className = `status ${cls}`;
        el.pad.classList.toggle('off', !ok);

        const bgm = state && state.bgm;
        const playingScene = bgm && bgm.playing !== null ? state.scenes.find((s) => s.index === bgm.playing) : null;
        el.now.textContent = playingScene ? `▶ ${playingScene.no} ${playingScene.name}` : '';

        const warns = [];
        if (state && state.quant && state.quant !== 'None') warns.push(`クオンタイズ ${state.quant}`);
        const bgmOn = Boolean(bgm && bgm.enabled);
        if (bgmOn && bgm.count === 0) warns.push('BGM トラックなし');
        if (bgmOn && bgm.count > 1) warns.push(`BGM トラックが ${bgm.count} 本`);
        el.warn.hidden = warns.length === 0;
        el.warn.textContent = warns.join(' / ');

        renderList(bgm);

        el.go.disabled = !ok || !selected;
        el.go.classList.toggle('fired', fired);
        el.goName.textContent = selected ? `${selected.no} ${selected.name}` : '';

        // BGM トラックを設定していない時は「BGM 停止」を出さず、全停止を横いっぱいにする
        const bgmBtn = el.holds.find((b) => b.dataset.hold === 'stopBgm');
        const showBgm = !state || bgmOn;
        if (bgmBtn.hidden === showBgm) {
            if (!showBgm && hold && hold.btn === bgmBtn) cancelHold();
            bgmBtn.hidden = !showBgm;
            el.stops.classList.toggle('single', !showBgm);
        }
        for (const b of el.holds) {
            const dis = !ok || (b.dataset.hold === 'stopBgm' && !(bgmOn && bgm.count === 1));
            if (dis && hold && hold.btn === b) cancelHold();
            b.disabled = dis;
        }

        el.result.textContent = result.text;
        el.result.className = `result ${result.cls}`;
    }

    function renderList(bgm) {
        const scenes = (state && state.scenes) || [];
        const key = JSON.stringify([scenes, bgm && bgm.playing, bgm && bgm.fired, selected && selected.index]);
        if (key === listKey) return; // 変わっていなければ描き直さない (スクロール中のちらつき防止)
        listKey = key;
        if (scenes.length === 0) {
            el.list.innerHTML = state ? '<div class="empty">シーンなし</div>' : '';
            return;
        }
        const top = el.list.scrollTop;
        el.list.innerHTML = scenes.map((s) => {
            const playing = bgm && bgm.playing === s.index;
            const trig = bgm && bgm.fired === s.index;
            const sel = selected && selected.index === s.index;
            const mk = trig ? '▷' : playing ? '▶' : sel ? '■' : '';
            const cls = ['scene', playing && 'playing', trig && 'trig', sel && 'sel'].filter(Boolean).join(' ');
            return `<button class="${cls}" data-index="${s.index}" role="option" aria-selected="${sel ? 'true' : 'false'}">`
                + `<span class="no">${s.no}</span><span class="mk">${mk}</span><span class="nm">${esc(s.name)}</span></button>`;
        }).join('');
        el.list.scrollTop = top;
    }

    render();
})();
