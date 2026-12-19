# ScenePad

iPad (StageMix の横の Slide Over) から、叩き PC の Ableton Live のシーンを起動・停止する画面。設計は [docs/261218-2350_scenepad-design.md](../../docs/261218-2350_scenepad-design.md)。

- シーン一覧から選んで GO。BGM 停止・全停止は 0.5 秒の長押し (同じボタンの上で離す)
- `config.json` の `bgmTrack` にトラック名を書くと、そのトラックで「鳴っているシーン」を表示し、「BGM 停止」ボタンが出る。既定は空 (シーンの起動と全停止だけ)
- 名前が空のシーンと `--` で始まるシーンは一覧に出さない (区切りに使う)

## 起動

suite-launcher から ScenePad を起動する (osc-router も一緒に起動する)。ランチャーの ScenePad の「QRコード」か、PC のブラウザで開く `http://localhost:3003/pair` に登録用の QR が出る。

## iPad の準備

1. 「設定 → マルチタスクとジェスチャ」で「ウィンドウ表示アプリ」を選ぶ。4・5 本指のジェスチャはオフのまま (Yamaha の推奨)
2. ランチャーの「QRコード」(または `/pair` の卓のネットワーク側の QR) を iPad のカメラで読んで開く。何度読んでもよい
3. 共有 → 「ホーム画面に追加」
4. StageMix を最大化して開き、ScenePad を開いてウィンドウ左上のコントロールを長押し → Slide Over

「未登録」と出たら 2 からやり直す。`/pair` の「QR を作り直す」を押すと、登録済みの iPad はすべて登録し直しになる。

## 叩き PC のネットワーク

- 卓のネットワークに**有線**でつなぐ (AP の LAN ポートか、卓とのスイッチ)
- IP は固定。卓・AP・ほかの固定機器と、AP の DHCP の範囲に重ならない番号。サブネットは卓と同じ。デフォルトゲートウェイは空
- **卓側の IP はできるだけ全現場で同じ値にする**。ホーム画面のアイコンは追加した時の IP に結びつくので、IP が変わると登録し直しになる
- PC で DHCP サーバー・ネットワークブリッジ・インターネット共有を使わない
- AP の設定 (IGMP スヌーピング・端末間の分離) は変えない。iPad から開けない時は AP の「端末間の分離」を疑う

## Windows ファイアウォール (管理者の PowerShell)

卓のネットワークは「識別されていないネットワーク (パブリック)」になる。`192.168.0.0/24` は卓のサブネットに置き換える。

```powershell
# iPad から ScenePad (TCP 3003) へ届くようにする
New-NetFirewallRule -DisplayName "ScenePad 3003" -Direction Inbound -Protocol TCP -LocalPort 3003 -RemoteAddress 192.168.0.0/24 -Action Allow -Profile Any

# AbletonOSC と各ツールの OSC (UDP 11000-11006) に外から届かないようにする
# Windows ファイアウォールは PC 内 (127.0.0.1) の通信を通常は止めない。入れた後に ScenePad が「接続中」になることを確かめる
New-NetFirewallRule -DisplayName "AbletonOSC block LAN" -Direction Inbound -Protocol UDP -LocalPort 11000-11006 -RemoteAddress Any -Action Block -Profile Any
```

ブロックの規則は許可の規則より優先される。Live・node の初回起動時に「許可」した規則が残っていても UDP 11000-11006 は外から届かなくなる。

## Mac で使う

ScenePad のコードは Windows と同じ。起動は `AbletonOSC Suite Launcher.app` (ランチャー全体の Mac の手順は [docs/261113-2003_mac-setup.md](../../docs/261113-2003_mac-setup.md))。違うのはネットワークとファイアウォールの設定だけ。

- **固定 IP**: システム設定 → ネットワーク → 卓につないだ有線 (Ethernet・USB LAN) → 詳細 → TCP/IP → IPv4 の構成を「手入力」。IP アドレスとサブネットマスクだけ入れ、ルーターは空
- **ファイアウォール** (システム設定 → ネットワーク → ファイアウォール → オプション。Mac のファイアウォールはポートではなくアプリごと):
  - ScenePad を初めて起動した時に「"node" へのネットワーク受信接続を許可しますか?」が出たら「許可」
  - 一覧に Ableton Live を足して「外部からの接続をブロック」にする。卓の LAN から AbletonOSC (UDP 11000) に届かなくなる (Windows の UDP 11000-11006 のブロックにあたる)
- **ローカルネットワークの許可** (macOS 15 以降): ScenePad は iPad からの接続を受けるだけなので要らない。受けるだけの通信と、ターミナルから起動したプログラムはこの許可の対象外 ([Apple TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy))

Live を「外部からの接続をブロック」にしても、PC 内 (127.0.0.1) の OSC は届き、iPad からつながって操作できる (2026-12-19 Mac 実機で確認)。〈未確認〉Ableton Link など、ほかの機能の受信に影響が出ないか。影響が出る時は Live のブロックを外す (その場合、卓の LAN から AbletonOSC へ届く状態になる)。

## Live なしで試す

```powershell
node scripts/fake-ableton.js --port 11100 --reply-port 11106
```

別のウィンドウで ScenePad をそのポートに向けて起動する。

```powershell
$env:ABLETON_PORT=11100; $env:OSC_PORT=11106; $env:PORT=3103; node server.js
```

Mac のターミナルでは `ABLETON_PORT=11100 OSC_PORT=11106 PORT=3103 node server.js`。

疑似 Live は `q` + Enter で応答を止め (Live 応答なしの状態)、もう一度で再開する。`quant 4` + Enter でクオンタイズを 1 Bar にする。

## テスト

```powershell
npm test
```
