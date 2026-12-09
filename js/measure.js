// ==========================================
// STEP 2：聴力測定
// 静寂下 → 雑音下（STEP 2b、換気扇 50 dB）の順に、同じ上昇法で閾値を測る。
// 雑音下の値を本番の開始音量に使う。2 つの差がその人のマスキング量になる。
// ==========================================
const AUDIO_PATHS = {
    noise: 'assets/noise/kankisen.wav'
};

const TARGET_FREQ = TONE.FREQ;
const TARGET_TYPE = TONE.TYPE;
const NOISE_DB = 50;   // 本番（game.js）と同じ

// 条件ごとの違い。上限は、静寂下は従来どおり 60 dB、雑音下は本番の上限と同じ 80 dB。
const CONDITIONS = {
    quiet: {
        label: '静寂下',
        maxDB: 60,
        leadMs: 2000,
        storageKey: 'userBaseThresholdDB',
        lead: '静寂下で提示音を段階的に大きくし、聞こえ始める音圧（閾値）を測定します。続けて、換気扇の音を流した中で同じ測定をします。所要は合わせて約6分です。',
        note: '開始後2秒で1回目が鳴ります。測定中は室内を静かに保ってください。'
    },
    noise: {
        label: '雑音下',
        maxDB: 80,
        // 換気扇の音に慣れてから 1 回目を鳴らす
        leadMs: 5000,
        storageKey: 'userNoiseThresholdDB',
        lead: '換気扇の音を流した中で、静寂下と同じ測定をします。換気扇の音は測定が終わるまで流れ続けます。',
        note: '開始と同時に換気扇の音が流れ、5秒後に1回目の提示音が鳴ります。換気扇の音には反応しないでください。'
    }
};

let audioCtx;
let noiseBuffer = null;
let noiseSource = null;
let currentVol = 0;
let isMeasuring = false;
let condition = 'quiet';
let quietResultDB = null;

let currentDB = 0;
const DB_STEP = 5;
const MIN_DB = 0;
const TONE_DURATION = 0.5;
const PAUSE_DURATION = 1.0;
const DROP_DB = DB_STEP * 3;

// 同じ音量で2回押されたときだけ確定する
let lastKeyPressedDB = null;
let restartFrom = null;
let acceptingResponse = false;
let respondedThisTone = false;

const els = {
    loadingPanel: document.getElementById('loadingPanel'),
    measurePanel: document.getElementById('measurePanel'),
    interPanel: document.getElementById('interPanel'),
    resultPanel: document.getElementById('resultPanel'),
    statusBox: document.getElementById('statusBox'),
    btnStartMeasure: document.getElementById('btnStartMeasure'),
    btnToNoise: document.getElementById('btnToNoise'),
    quietValue: document.getElementById('quietValue'),
    interQuietValue: document.getElementById('interQuietValue'),
    noiseValue: document.getElementById('noiseValue'),
    maskValue: document.getElementById('maskValue'),
    stepCounter: document.getElementById('stepCounter'),
    stepBox: document.getElementById('stepBox'),
    stepMeter: document.getElementById('stepMeter'),
    lead: document.getElementById('measureLead'),
    note: document.getElementById('measureNote'),
    conditionTag: document.getElementById('conditionTag'),
    stepLabel: document.getElementById('stepLabel')
};

window.onload = async () => {
    if (!UI.requireParticipant()) return;
    try {
        initAudio();
        noiseBuffer = await loadAudioFromPath(AUDIO_PATHS.noise);
        els.loadingPanel.classList.add('hidden');
        setCondition('quiet');
        els.measurePanel.classList.remove('hidden');
    } catch (err) {
        els.loadingPanel.innerHTML = '<h3>音声ファイルを読み込めませんでした</h3>'
            + '<p class="instruction">ページを再読み込みしても解消しない場合は、実験者に申し出てください。</p>';
        els.loadingPanel.className = 'panel';
    }
};

function initAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
}

async function loadAudioFromPath(path) {
    const response = await fetch(path);
    const arrayBuffer = await response.arrayBuffer();
    return await audioCtx.decodeAudioData(arrayBuffer);
}

function maxDB() {
    return CONDITIONS[condition].maxDB;
}

function setCondition(key) {
    condition = key;
    const c = CONDITIONS[key];
    if (els.lead) els.lead.textContent = c.lead;
    if (els.note) els.note.textContent = c.note;
    if (els.conditionTag) els.conditionTag.textContent = `${key === 'quiet' ? '1' : '2'}/2　${c.label}`;
    if (els.stepLabel) els.stepLabel.textContent = '提示音の段階（上昇中）';
    els.statusBox.textContent = '「測定開始」を押すと始まります';
    els.statusBox.className = 'status-box';
    els.btnStartMeasure.disabled = false;
    els.btnStartMeasure.textContent = '測定開始';
    if (els.stepBox) els.stepBox.style.display = 'block';
    showStep(MIN_DB);
}

// ==========================================
// 雑音（換気扇）
// ==========================================
function playNoiseLoop() {
    stopNoise();
    noiseSource = audioCtx.createBufferSource();
    noiseSource.buffer = noiseBuffer;
    noiseSource.loop = true;
    const gain = audioCtx.createGain();
    gain.gain.value = TONE.noiseDbToGain(NOISE_DB);
    noiseSource.connect(gain).connect(audioCtx.destination);
    noiseSource.start();
}

function stopNoise() {
    if (!noiseSource) return;
    try { noiseSource.stop(); } catch (e) { /* already stopped */ }
    noiseSource = null;
}

// ==========================================
// 閾値測定ロジック
// ==========================================
els.btnStartMeasure.addEventListener('click', startMeasurement);
els.btnToNoise.addEventListener('click', () => {
    els.interPanel.classList.add('hidden');
    setCondition('noise');
    els.measurePanel.classList.remove('hidden');
});

async function startMeasurement() {
    if (audioCtx.state === 'suspended') audioCtx.resume();

    isMeasuring = true;
    currentDB = MIN_DB;
    lastKeyPressedDB = null;
    restartFrom = null;
    acceptingResponse = false;
    respondedThisTone = false;
    els.btnStartMeasure.disabled = true;
    if (document.activeElement) document.activeElement.blur();

    if (els.stepBox) els.stepBox.style.display = "block";
    showStep(MIN_DB);

    if (condition === 'noise') {
        playNoiseLoop();
        els.statusBox.textContent = "換気扇の音を再生中　－　まもなく提示音が始まります";
        els.statusBox.className = "status-box";
    }

    await new Promise(resolve => setTimeout(resolve, CONDITIONS[condition].leadMs));
    if (!isMeasuring) return;

    while (isMeasuring && currentDB <= maxDB()) {
        respondedThisTone = false;
        acceptingResponse = true;
        showStep(currentDB);

        els.statusBox.textContent = "再生中　－　聞こえたらスペースキー";
        els.statusBox.className = "status-box is-playing";

        currentVol = TONE.dbToGain(currentDB);

        if (!isMeasuring) break;
        await playTone(currentVol, TONE_DURATION);

        if (!isMeasuring) break;
        els.statusBox.textContent = "待機中";
        els.statusBox.className = "status-box";

        await new Promise(resolve => setTimeout(resolve, PAUSE_DURATION * 1000));
        acceptingResponse = false;
        if (!isMeasuring) break;

        if (restartFrom !== null) {
            currentDB = clampDb(restartFrom);
            restartFrom = null;
        } else if (currentDB >= maxDB()) {
            abortAtCeiling();
            break;
        } else {
            currentDB = clampDb(currentDB + DB_STEP);
        }
    }
    acceptingResponse = false;
}

function clampDb(db) {
    return Math.max(MIN_DB, Math.min(maxDB(), db));
}

function showStep(db) {
    const step = Math.max(1, (db / DB_STEP) + 1);
    const total = (maxDB() / DB_STEP) + 1;
    if (els.stepCounter) els.stepCounter.textContent = String(step);
    // 何段目かを目でも分かるようにする。
    if (els.stepMeter) {
        els.stepMeter.innerHTML = Array.from({ length: total },
            (_, i) => `<i class="${i < step ? 'on' : ''}"></i>`).join('');
    }
}

function abortAtCeiling() {
    isMeasuring = false;
    acceptingResponse = false;
    restartFrom = null;
    stopNoise();
    els.statusBox.innerHTML = `上限の ${maxDB()} dB まで上昇しましたが、反応がありませんでした。測定を中断します。`
        + '<span class="instruction" style="display:block;font-size:0.84rem;font-weight:400;">'
        + "スピーカーの出力とスペースキーの動作を確認し、実験者に申し出てください。</span>";
    els.statusBox.className = "status-box is-error";
    if (els.stepBox) els.stepBox.style.display = "none";
    els.btnStartMeasure.disabled = false;
    els.btnStartMeasure.textContent = `${CONDITIONS[condition].label}の測定をやり直す`;
}

function playTone(volume, duration) {
    return new Promise(resolve => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = TARGET_TYPE;
        osc.frequency.value = TARGET_FREQ;
        gain.gain.value = volume;
        osc.connect(gain).connect(audioCtx.destination);
        osc.start();
        setTimeout(() => {
            osc.stop();
            osc.disconnect();
            resolve();
        }, duration * 1000);
    });
}

// ==========================================
// 判定・ループ処理
// ==========================================
function finishMeasurement() {
    isMeasuring = false;
    acceptingResponse = false;
    stopNoise();
    const db = currentDB;
    localStorage.setItem(CONDITIONS[condition].storageKey, db);

    if (condition === 'quiet') {
        quietResultDB = db;
        // 雑音下を測り直す前の古い値を本番に持ち込まない
        localStorage.removeItem(CONDITIONS.noise.storageKey);
        localStorage.setItem('userBaseThresholdGain', TONE.dbToGain(db));
        els.interQuietValue.textContent = `${db} dB`;
        els.measurePanel.classList.add('hidden');
        els.interPanel.classList.remove('hidden');
        return;
    }

    showResult(quietResultDB, db);
}

function showResult(quietDB, noiseDB) {
    els.statusBox.textContent = "測定完了";
    els.statusBox.className = "status-box is-ok";
    if (els.stepBox) els.stepBox.style.display = "none";

    els.quietValue.textContent = `${quietDB} dB`;
    els.noiseValue.textContent = `${noiseDB} dB`;
    const mask = noiseDB - quietDB;
    els.maskValue.textContent = `${mask >= 0 ? '+' : ''}${mask} dB`;

    els.measurePanel.classList.add('hidden');
    els.resultPanel.classList.remove('hidden');
}

document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && isMeasuring) e.preventDefault();
}, true);

document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !isMeasuring || !acceptingResponse || respondedThisTone) return;
    e.preventDefault();
    respondedThisTone = true;
    if (lastKeyPressedDB === currentDB) {
        finishMeasurement();
        return;
    }
    lastKeyPressedDB = currentDB;
    restartFrom = Math.max(MIN_DB, currentDB - DROP_DB);
});

// ページを離れるときに換気扇を止める
window.addEventListener('pagehide', stopNoise);
