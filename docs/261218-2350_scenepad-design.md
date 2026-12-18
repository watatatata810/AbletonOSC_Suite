# iPad 用シーン起動画面 (ScenePad) 設計案

**作成日**: 2026-12-18
**状態**: 設計案 (未実装)。Codex のレビュー (2026-12-18) を反映済み。次は実装計画 (plan) に落とす

## 1. 目的

卓の Wi-Fi に iPad をつなぎ StageMix でチューニングしている時に、手元の iPad から Ableton Live のシーンを起動・停止する。叩き PC は卓のそばに置いたまま、StageMix と同じネットワークにつなぐ。

- StageMix の操作をできるだけ邪魔しない (画面・通信の両方)
- 誤操作で曲が出ない・止まらない
- 卓のネットワークに余計な負荷をかけない

## 2. 決まったこと (2026-12-18 ユーザー決定)

| 項目 | 決定 |
|---|---|
| 作り方 | ホーム画面 Web アプリ。叩き PC の Node サーバーが配り、iPad は Safari の「ホーム画面に追加」で開く。ネイティブアプリ・TouchOSC は使わない |
| 操作 | シーン一覧から選んで (選択)、GO で起動 |
| ほかの機能 | 停止 (BGM トラックだけ)・全停止 |
| 端末 | StageMix と同じ iPad。StageMix を主画面に、この画面を Slide Over で横に浮かべる |
| 置き場所 | AbletonOSC_Suite の新パッケージ `packages/ScenePad`。DaihonTrigger には手を入れない |

## 3. 調べて分かった前提

| 項目 | 内容 | 出典 |
|---|---|---|
| AbletonOSC の通知先 | 受信のたびに既定の送り先を「最後に受信した相手の IP」へ書き換える。iPad から AbletonOSC へ直接送ると、listen の通知が iPad へ流れ、PC 上の viewWaves・LtcSender が止まる。**iPad は必ず PC の Node を通す** | ローカルの `abletonosc/osc_server.py` (`process()` 内の `self._remote_addr = ...`) |
| `stop_listen` | AbletonOSC のリスナーは全パッケージ共通。送ると viewWaves の監視まで止まる。ScenePad は送らない | LtcSender 設計書 3 章 |
| シーン起動 | `/live/scene/fire <0 始まり>`。`/live/scene/fire_selected` は「Live で選択中のシーン」を起動するもので番号を取らない | `abletonosc/scene.py` |
| 起動のタイミング | Live の起動クオンタイズに従う。Global が 1 Bar だと小節の頭まで待つ。即出しには Global None | ableton-live スキル |
| 鳴っているかの判定 | フォローアクション付きのクリップは鳴っていても `is_playing=False` になる。トラックの `playing_slot_index` で判定する | LtcSender 設計書 2 章 |
| 停止 | トラック単位 `/live/track/stop_all_clips <track>`、全体 `/live/song/stop_all_clips`。AbletonOSC は OSC の引数をそのまま Live のメソッドに渡すので、`/live/song/stop_all_clips 0` は `Song.stop_all_clips(Quantized=0)` = クオンタイズを待たずに止める | AbletonOSC README・ローカルの `abletonosc/handler.py` `_call_method` |
| 一括取得 | 手元の AbletonOSC には `/live/song/get/track_names` があるが、`/live/song/get/scenes/name` は無い (シーン名は 1 つずつ問い合わせる) | ローカルの `abletonosc/song.py` |
| 起動の対象 | シーン起動では空のスロットの Stop ボタンも効く (そのトラックが止まる) | Codex 調べ: https://www.ableton.com/en/manual/session-view/ |
| StageMix とアプリ切り替え | CL/QL StageMix V8.1 以降は、バックグラウンドから戻ると卓へ再接続を試みる (=フルスクリーンで切り替えると毎回再接続) | KB `clql_stagemix_v8.5_ユーザーガイド` |
| マルチタスク用ジェスチャ | 4 本以上のフェーダーを同時に動かすため、Yamaha はオフを推奨 | KB `dm_stagemix_ユーザーガイド` p.60 |
| iPadOS 26 の Slide Over | 26.0 で一度外れ、26.1 で復活。ウィンドウ左上のコントロールを長押しして Slide Over を選ぶ。4・5 本指のジェスチャをオフにしたままでも使える | Codex 調べ: https://support.apple.com/ja-jp/123074 ・ https://support.apple.com/ja-jp/125309 (〈未確認〉実機で確かめる) |
| StageMix のウィンドウ対応 | Yamaha の資料に Split View / Slide Over / ステージマネージャの記載は無い | Codex 調べ (〈未確認〉実機で確かめる) |
| Web アプリのバックグラウンド | 画面外・バックグラウンドの Safari / ホーム画面アプリは JS とソケットが止まりうる。見えている Slide Over で動き続けるかは保証が無い | https://webkit.org/blog/8970/ (〈未確認〉実機で確かめる) |

## 4. 全体の構成

```
iPad (ホーム画面 Web アプリ)
   |  HTTP + Socket.IO  (卓の Wi-Fi、TCP 3003)
   v
叩き PC: ScenePad (Node, 新パッケージ)
   |  OSC 127.0.0.1:11000              ^ 11006 (osc-router が複製転送)
   v                                   |
AbletonOSC --> Live            osc-router <-- 11001 -- AbletonOSC
```

- `config.json` に `{ "name": "ScenePad", "httpPort": 3003, "oscPort": 11006 }` で追加し、suite-launcher から起動する
- Live との通信は LtcSender の `lib/live.js` (問い合わせと返信の対応づけ・バンドル) をその場所から `require` して使う。LtcSender には手を入れない (共有フォルダへの移設は、3 つ目の利用者が出た時に考える)
- Live への問い合わせは PC 内 (127.0.0.1) で完結し、卓の Wi-Fi には iPad との差分だけが流れる

## 5. 画面

Slide Over の幅 (約 320pt) で使える縦長の 1 画面。説明文は置かない。

```
┌──────────────────────┐
│ ● 接続中   BGM: 12 Opening │  ← 接続状態 (iPad 切断・同期中・Live 応答なし・接続中) / BGM で鳴っているシーン
├──────────────────────┤
│  1  客入れ               │
│  2  客入れ 2             │
│ ▶12 Opening        (緑)  │  ← 鳴っている
│ ▷13 転換 (点滅)          │  ← 起動待ち
│ ■14 エンディング (黄)    │  ← iPad で選択中
│  …  (スクロール)         │
├──────────────────────┤
│ [      GO  14 エンディング      ] │  ← 選択中のシーン名を GO に表示
│ [BGM 停止]     [全停止]  │  ← 長押し 0.5 秒
└──────────────────────┘
```

- シーン行: Live の行番号 (1 始まり、OSC には 0 始まりで渡す) とシーン名。名前が空のシーンと、名前が `--` で始まるシーン (区切り) は出さない
- 色: 鳴っている = 緑、起動待ち = 緑の点滅、iPad で選択中 = 黄。色だけでなく記号 (▶ ▷ ■) も付ける。BGM の無いシーンも GO できる (鳴っている表示は BGM トラックだけで判断する)
- GO: 選択中のシーン名を表示した大きなボタン。押すと選択を解除する (連打で同じ曲を出し直さない)
- BGM 停止・全停止: 長押しで実行。押してから **500ms 以上**経ち、**同じボタンの上で指を離した時**に 1 回だけ実行する。ボタンの外へ指が出た・`pointercancel`・画面が隠れた・同期が外れた時は取り消す。押している間にゲージが伸びる
- 状態の帯 (1 行): 「iPad 切断」「同期中」「Live 応答なし」「接続中」を分けて出す。「接続中」以外では GO と停止を押せない (灰色)
- 操作の結果 (GO・停止の横に小さく): 「送信中」「送信済み」「拒否: <理由>」「結果不明」。BGM の観測した状態 (再生中・起動待ち・停止待ち・不明) とは別に出す
- 警告 (帯で 1 行): Global クオンタイズが None でない時「クオンタイズ 1 Bar」、BGM トラックが 0 本・2 本以上の時「BGM トラックなし」「BGM トラックが 2 本」(この時 BGM 停止は押せない)

## 6. 操作の安全

Codex の指摘 (Socket.IO は切断中の送信を溜めて、再接続後にまとめて送る) への対策。

1. **切断中の操作は送らない**: GO・停止は「iPad と Node が接続中」かつ「同期済み」かつ「Live が応答している」時だけ押せる。送信は Socket.IO の `volatile` と ack (応答待ち 2 秒) を使い、`retries` は設定しない
2. **同期の世代に結びつける**: Node は接続ごと・再同期ごとに新しい同期 ID を発行し、全状態と一緒に iPad へ渡す。操作要求はその同期 ID を持ち、Node は同期 ID が現在の接続のものでない要求を実行せず拒否する (切断中に溜まった送信が再接続後に届いても、古い同期 ID なので実行されない)。同じ要求 ID は 2 度実行しない (直近 1 分ぶんだけ覚える)
3. **Live が生きているか**: Node は Live から最後に正常な返信が来た時刻を持ち、1.5 秒以上返信が無ければ「Live 応答なし」として OSC を送る前に拒否する (osc-router・AbletonOSC・Live のどれが止まってもここで止まる)
4. **起動直前の照合**: GO の要求には「iPad に見えていたシーン名」を入れる。Node は OSC を送る直前にそのシーン番号の名前を Live に問い合わせ、一致しなければ「一覧が変わりました」で拒否し、全状態を送り直す。BGM 停止は直前にトラック名を引き直し、設定名と完全一致するトラックがちょうど 1 本の時だけ実行する
5. **結果は勝手に送り直さない**: 2 秒で ack が無ければ「結果不明」と出して終わる
6. **復帰時**: `visibilitychange`・`pageshow`・Socket.IO の `connect` で全状態を取り直し、選択と押しかけの長押しを消す。取り直すまで操作を止める
7. **運用の約束**: ScenePad を使っている間は、Live でシーン・トラックの並べ替えとセットの切り替えをしない (照合は直前の確認であって、照合から発火までの間の編集までは防げない)

## 7. Live との通信 (PC 側)

| 何を | どうやって | 間隔 |
|---|---|---|
| BGM トラックの再生・起動待ち | `/live/track/get/playing_slot_index`・`fired_slot_index` をバンドルで問い合わせ | 250ms (前の問い合わせが返ってから次を送る) |
| シーン一覧 | `num_scenes` と各 `scene/get/name` | 5 秒 |
| トラック一覧 (BGM トラックの番号を名前から引く) | `/live/song/get/track_names` | 5 秒 |
| Global クオンタイズ | `/live/song/get/clip_trigger_quantization` | 5 秒 |

- **リスナー (`start_listen`) は使わず定期問い合わせにする**。Live の再起動・AbletonOSC の読み直しでリスナーが消えても自然に戻るため。問い合わせは PC 内で完結するので卓のネットワークには影響しない
- 返信は osc-router が全パッケージへ複製するので、他のパッケージの問い合わせの返信も届く。`live.js` の「アドレスと先頭の引数で自分の問い合わせと対応づける」仕組みに任せる
- 「鳴っているシーン」は **BGM トラック** の `playing_slot_index` で決める。BGM トラックは `config.json` に名前で書く (既定 `BGM`)。番号ではなく名前にするのはトラックの並べ替えに強くするため。`fired_slot_index` が `-2` の時は「停止待ち」
- iPad へは変化があった時に**小さな状態全体**を送り直す (1 台で使うので差分の順番を管理しない)。状態には連番を付け、iPad は古い連番の状態で新しい表示を上書きしない
- 起動: `/live/scene/fire <番号>`
- BGM 停止: `/live/track/stop_all_clips <BGM トラック>`。〈要確認〉`Track.stop_all_clips` にもクオンタイズを外す引数を渡せるか (渡せれば `0` を付ける)。再生中・起動待ちのどちらでも止まるか
- 全停止: `/live/song/stop_all_clips 0`。**セッションビューの全クリップを即時に止める**。トランスポート (再生ボタン) は止めない。アレンジメントの再生や LTC トラックも止まるかは実機で確かめる。全トラックの状態は見ていないので、結果の表示は「送信済み」まで
- `fire` は Live の選択シーンも動かす (Select Next Scene on Launch がオンなら次へ)。卓のそばで順送りの GO を使う運用と混ぜる時は注意。〈要確認〉実機での選択の動き
- 即出しには Global クオンタイズ None に加え、クリップ個別の Launch Quantization も確認する (仕込みの時に。ScenePad は Global だけ警告する)

## 8. 第三者からの操作を防ぐ

同じ Wi-Fi に演者の MonitorMix 用スマホなどがいるため、URL を知っているだけでは操作できないようにする。暗号化は無い (HTTP) ので、目的は「誤操作の防止」までとする。

- 初回起動時にトークン (ランダム 128 ビット) を作り `packages/ScenePad/.token` に保存 (git 管理外)
- ペアリング画面 `/pair` に、PC の IPv4 アドレスごとの QR (`http://<IP>:3003/?k=<トークン>`) と NIC の名前を並べる。どの NIC が卓のネットワークかはユーザーが選ぶ (launcher の `getLocalIP()` は最初に見つかった NIC を返すため使わない)。`/pair` とトークンの作り直しは、**接続元がループバック (127.0.0.1 / ::1) の時だけ**応じる
- `?k=` 付きで開くと Cookie (HttpOnly・SameSite=Strict・期限 1 年) を設定し、トークンを外した URL へ転送する。HTTP・Socket.IO の接続の両方で Cookie を確かめる
- manifest の `start_url` は固定の `/`。iPadOS 17.2 以降は「ホーム画面に追加」の時に Safari の Cookie がアプリへ写される (https://webkit.org/blog/14787/)。〈未確認〉現場の iPad・HTTP・固定 IP で、追加・アプリの再起動で Cookie が残るか実機で確かめる。Cookie が無い時は「PC の QR を読んで登録し直す」とだけ出す
- トークンを作り直すとすべての iPad の登録が無効になり、つながっている Socket.IO も切る (ペアリング画面にボタンを置く)

## 9. ネットワークの準備 (README に書く)

- 叩き PC は卓のネットワークに**有線**でつなぐ (AP の LAN ポートか、卓とのスイッチ)
- IP は固定。卓・AP・ほかの固定機器と、AP の DHCP の範囲に重ならない番号にする。サブネットは卓と同じ。デフォルトゲートウェイは空 (別の NIC でネットにつないでいても経路を奪わない)
- PC で DHCP サーバー・ネットワークブリッジ・インターネット共有を使わない
- Windows ファイアウォール: 卓のネットワークは「識別されていないネットワーク (パブリック)」になるので、TCP 3003 の受信を許可するルールを足す。受信元は卓のサブネットに絞る
- **必須**: AbletonOSC の UDP 11000 (と osc-router・各パッケージの UDP 11001〜11006) に卓のネットワークから届かないようにする。AbletonOSC は 0.0.0.0 で待ち受けており、届くと ScenePad の認証を通らずに Live を操作でき、通知の送り先も奪われる。既存の受信許可ルール (Live・node の初回起動時に許可したもの) も確認し、PC 内の通信 (127.0.0.1) は動くことを確かめる
- AP の設定 (IGMP スヌーピング・端末間の分離) は変えない。iPad から PC へ TCP が届かない時は、AP の「端末間の分離」を疑う

## 10. iPad の使い方 (README に書く)

1. 「設定 → マルチタスクとジェスチャ」で「ウィンドウ表示アプリ」を選び、4・5 本指のジェスチャはオフのまま (Yamaha の推奨)
2. PC のペアリング画面の QR を iPad のカメラで読み、Safari で開く → 共有 → 「ホーム画面に追加」
3. StageMix を最大化して開く。ScenePad を開き、ウィンドウ左上のコントロールを長押し → Slide Over
4. Slide Over は画面の端へ寄せて隠せる。出した時に自動で状態を取り直す

## 11. 実機で確かめる項目

進め方: 実装 → 自宅で Live と iPad で確認 → **現場の空き時間に StageMix との同居を確かめる (合格条件)** → 合格したら本番で使う。合格条件は次の 3 つ (卓・StageMix の版・iPad・iPadOS の版を記録する)。

- [ ] **合格条件 1**: StageMix を最大化したまま、ScenePad を Slide Over で出せる (StageMix 側のフェーダー・CUE が隠れない位置に置ける)
- [ ] **合格条件 2**: ScenePad を操作している間も、StageMix の卓との接続・メーターが続く。往復しても再接続が走らない
- [ ] **合格条件 3**: Slide Over を隠して出した直後に、古い状態のまま操作できない (同期が済むまで灰色)。何秒で操作できるようになるか

その他:

- [ ] 切断中・隠している間に押した GO が、後から発火しないこと
- [ ] Node は動いたまま Live・osc-router を止めた時に「Live 応答なし」になり、GO が拒否されること
- [ ] ホーム画面に追加したアプリで Cookie が引き継がれ、アプリを閉じて開き直しても残るか (8 章)
- [ ] 長押しが、Slide Over の端のスワイプ・スクロール・2 本指で誤って成立しないこと
- [ ] BGM 停止が再生中・起動待ちのどちらでも効くか。全停止 (`stop_all_clips 0`) でアレンジメント・LTC トラックがどうなるか。Global None / 1 Bar の両方で
- [ ] PC をつなぐ前と後で、StageMix の卓の検出・メーター・フェーダーの反応が変わらないか
- [ ] MonitorMix のスマホなど、ペアリングしていない端末から操作できないこと
- [ ] `fire` でシーンを起動した時、Live の選択シーンがどう動くか (Select Next Scene on Launch オン / オフ)
- [ ] Global クオンタイズ None で、押してから鳴るまでの時間

## 12. やらないこと (今回)

- 順送りの GO (ユーザーが一覧選択を選んだため)
- フェードアウト・残り時間・波形の表示
- ネイティブアプリ・TouchOSC
- iPhone 向けの画面 (同じ画面が開けるので、必要になった時に崩れを直す程度)
