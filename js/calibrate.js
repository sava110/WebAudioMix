let audioCtx;
let osc = null;
let gainNode = null;

const status = document.getElementById('statusBox');

// イベントリスナーの設定
document.getElementById('btn60dB').addEventListener('click', () => startRefTone(60));
document.getElementById('btn50dB').addEventListener('click', () => startRefTone(50));
// 測定・本番の上限 80 dB でも比例して大きくなり、歪まないかを確かめる
document.getElementById('btn80dB').addEventListener('click', () => startRefTone(80));
document.getElementById('btnStop').addEventListener('click', stopTone);
document.getElementById('btnNextStep').addEventListener('click', () => {
    stopTone();
    UI.markDone('calibrate');
    location.href = 'measure.html';
});

function startRefTone(targetDB) {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    stopTone(); // 既存の音を止める

    osc = audioCtx.createOscillator();
    gainNode = audioCtx.createGain();

    osc.type = TONE.TYPE;
    osc.frequency.value = TONE.FREQ;

    // 本番・測定と同じ式（60dB のデジタルゲインは TONE.ATTEN = 0.07）
    const targetGain = TONE.dbToGain(targetDB);
    gainNode.gain.value = targetGain;

    osc.connect(gainNode).connect(audioCtx.destination);
    osc.start();

    status.innerHTML = `再生中　<b>${targetDB} dB</b>`
        + `<span class="instruction" style="display:block;font-size:0.8rem;font-weight:400;">`
        + `騒音計が ${targetDB} dB を示すまで PC の出力音量を調整（gain ${targetGain.toFixed(4)}）</span>`;
    status.className = 'status-box is-playing';
}

function stopTone() {
    if (osc) {
        osc.stop();
        osc.disconnect();
        osc = null;
    }
    status.textContent = "停止中";
    status.className = 'status-box';
}