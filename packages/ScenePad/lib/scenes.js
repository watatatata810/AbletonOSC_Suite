/**
 * Live から取ったシーン名・トラック名を、iPad に見せる形に整える (純粋関数)。
 */

/** 区切り用のシーン (名前が空、または `--` で始まる) は一覧に出さない */
const isVisibleScene = (name) => typeof name === 'string' && name.trim() !== '' && !name.trim().startsWith('--');

/**
 * @param {string[]} names - Live のシーン名 (0 始まりの並び)
 * @returns {{ index: number, no: number, name: string }[]} index は OSC に渡す 0 始まり、no は画面に出す 1 始まり
 */
const visibleScenes = (names) => names
    .map((name, index) => ({ index, no: index + 1, name: typeof name === 'string' ? name.trim() : '' }))
    .filter((s) => isVisibleScene(s.name));

/**
 * BGM トラックを名前の完全一致で探す。ちょうど 1 本の時だけ番号を返す
 * @returns {{ count: number, index: number|null }}
 */
const findBgmTrack = (trackNames, bgmName) => {
    const hits = [];
    (trackNames || []).forEach((name, i) => {
        if (name === bgmName) hits.push(i);
    });
    return { count: hits.length, index: hits.length === 1 ? hits[0] : null };
};

/**
 * Live のクリップ起動クオンタイズ (Song.clip_trigger_quantization) を表示用の名前にする。
 * 0 = None。並びは LOM の定義 (None, 8 Bars, 4 Bars, 2 Bars, 1 Bar, 1/2, 1/2T, 1/4, 1/4T, 1/8, 1/8T, 1/16, 1/16T, 1/32)
 */
const QUANT_NAMES = ['None', '8 Bars', '4 Bars', '2 Bars', '1 Bar', '1/2', '1/2T', '1/4', '1/4T', '1/8', '1/8T', '1/16', '1/16T', '1/32'];
const quantName = (q) => (Number.isInteger(q) && QUANT_NAMES[q]) || null;

module.exports = { isVisibleScene, visibleScenes, findBgmTrack, quantName };
