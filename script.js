"use strict";

const MAX_CHARACTERS_PER_LINE = 16;

let allWords = [];
let filteredWords = [];
let currentWordIndex = 0;
let currentWordObject = null;
let currentTheme = "";
let correctFirstAttempt = 0;
let totalAttempted = 0;
let hasAttemptedCurrent = false;
let answeredCorrectly = false;
let mode = "check";
let timerInterval = null;
let timerSeconds = 0;
let timerRunning = false;
let hasTypedInCurrentList = false;
// 首屏自动朗读时用户还没操作过，浏览器拦掉是正常的，不该弹红色报错
let userHasInteracted = false;

const themeSelect = document.getElementById("theme");
const letterBoxesDiv = document.getElementById("letter-boxes");
const hiddenInput = document.getElementById("hidden-input");
const speakBtn = document.getElementById("speak-btn");
const actionBtn = document.getElementById("action-btn");
const messageDiv = document.getElementById("message");
const translationDiv = document.getElementById("translation");
const tipDiv = document.getElementById("tip");
const correctSpan = document.getElementById("correct-count");
const totalSpan = document.getElementById("total-attempts");
const accuracySpan = document.getElementById("accuracy");
const showAnswerBtn = document.getElementById("show-answer-btn");
const wordCountSpan = document.getElementById("word-count");
const timerDisplay = document.getElementById("timer-display");
const speechHintDiv = document.getElementById("speech-hint");
const speechHintText = document.getElementById("speech-hint-text");

// 记录页面是否已经被用户操作过（决定“自动播放被拦”要不要提示）
["pointerdown", "keydown", "touchstart"].forEach((type) => {
    document.addEventListener(type, () => {
        userHasInteracted = true;
    }, { passive: true });
});

init();

async function init() {
    setInteractiveState(false);

    try {
        const response = await fetch("words.json", { cache: "no-store" });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        allWords = validateVocabulary(data);
        populateThemes(data);
        clearWordDisplay();

        if (!allWords.length) {
            setMessage("词库中没有有效词汇。", "error");
        }
    } catch (error) {
        console.error("Error loading vocabulary:", error);
        clearWordDisplay();
        setMessage(
            "词库加载失败。请确认 words.json 与网页文件在同一目录，并通过本地服务器打开。",
            "error"
        );
    }
}

function validateVocabulary(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("words.json 的顶层必须是主题对象");
    }

    const normalized = [];

    Object.entries(data).forEach(([theme, entries]) => {
        if (!Array.isArray(entries)) {
            console.warn(`已跳过无效主题：${theme}`);
            return;
        }

        entries.forEach((item, index) => {
            if (!item || typeof item.word !== "string" || !item.word.trim()) {
                console.warn(`已跳过无效词条：${theme}[${index}]`);
                return;
            }

            const word = normalizeSpaces(item.word);
            const variants = Array.isArray(item.variants)
                ? item.variants
                : [word];

            const cleanVariants = [...new Set(
                [word, ...variants]
                    .filter(value => typeof value === "string" && value.trim())
                    .map(normalizeSpaces)
            )];

            const inferredCaseSensitive = /[A-Z]/.test(word);
            const caseSensitive = item.caseSensitive === true
                || (item.caseSensitive !== false && inferredCaseSensitive);

            normalized.push({
                word,
                translation: typeof item.translation === "string"
                    ? item.translation.trim()
                    : "",
                tip: typeof item.tip === "string" ? item.tip.trim() : "",
                theme,
                caseSensitive,
                variants: cleanVariants
            });
        });
    });

    return normalized;
}

function normalizeSpaces(value) {
    return value.trim().replace(/\s+/g, " ");
}

function populateThemes(data) {
    themeSelect.innerHTML = "";

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.disabled = true;
    placeholder.selected = true;
    placeholder.textContent = "-- 选择词汇列表 --";
    themeSelect.appendChild(placeholder);

    const validThemes = Object.keys(data).filter(theme =>
        allWords.some(item => item.theme === theme)
    );

    if (validThemes.length > 1) {
        const allOption = document.createElement("option");
        allOption.value = "all";
        allOption.textContent = "全部词汇";
        themeSelect.appendChild(allOption);
    }

    validThemes.forEach(theme => {
        const option = document.createElement("option");
        option.value = theme;
        option.textContent = theme;
        themeSelect.appendChild(option);
    });
}

themeSelect.addEventListener("change", event => {
    const selectedTheme = event.target.value;
    if (!selectedTheme) {
        clearWordDisplay();
        resetStats();
        resetTimer();
        return;
    }

    filterWordsByTheme(selectedTheme);
});

letterBoxesDiv.addEventListener("click", () => {
    if (!hiddenInput.disabled) {
        hiddenInput.focus();
    }
});

speakBtn.addEventListener("click", () => {
    // 即使环境不支持也让它可点：点一下就把原因讲清楚，比灰掉按钮有用
    if (!currentWordObject) return;
    speakWord(currentWordObject.word);
});

actionBtn.addEventListener("click", () => {
    if (mode === "check") {
        checkAnswer();
    } else if (mode === "next") {
        goToNextWord();
    } else if (mode === "restart") {
        restartCurrentTheme();
    }
});

showAnswerBtn.addEventListener("click", revealAnswer);

hiddenInput.addEventListener("input", () => {
    if (!currentWordObject) return;

    let value = hiddenInput.value;
    let pattern = selectDisplayVariant(value);

    value = insertExpectedSpaces(value, pattern);

    const maximumLength = Math.max(
        ...getVariants().map(variant => variant.length),
        1
    );

    if (value.length > maximumLength) {
        value = value.slice(0, maximumLength);
    }

    if (hiddenInput.value !== value) {
        hiddenInput.value = value;
    }

    pattern = selectDisplayVariant(value);
    renderLetterBoxes(pattern, value);

    if (!hasTypedInCurrentList && value.length > 0 && filteredWords.length) {
        hasTypedInCurrentList = true;
        startTimer();
    }
});

hiddenInput.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;

    event.preventDefault();

    if (mode === "check" && !answeredCorrectly) {
        checkAnswer();
    } else if (mode === "next") {
        goToNextWord();
    } else if (mode === "restart") {
        restartCurrentTheme();
    }
});

function filterWordsByTheme(theme) {
    currentTheme = theme;
    filteredWords = theme === "all"
        ? [...allWords]
        : allWords.filter(item => item.theme === theme);

    shuffleArray(filteredWords);
    resetStats();
    resetTimer();
    currentWordIndex = 0;
    updateWordCount();

    if (filteredWords.length) {
        loadWord(0);
    } else {
        clearWordDisplay();
        setMessage("这个词库目前没有有效词汇。", "error");
    }
}

function loadWord(index) {
    currentWordObject = filteredWords[index] || null;
    if (!currentWordObject) return;

    cancelSynthesis();

    hasAttemptedCurrent = false;
    answeredCorrectly = false;
    mode = "check";

    hiddenInput.value = "";
    hiddenInput.disabled = false;
    actionBtn.disabled = false;
    actionBtn.textContent = "Check";
    showAnswerBtn.disabled = false;
    speakBtn.disabled = false;

    translationDiv.textContent = "";
    setMessage("");
    updateTip();
    renderLetterBoxes(currentWordObject.word, "");

    hiddenInput.focus();
    speakWord(currentWordObject.word);
}

function updateTip() {
    if (!currentWordObject) {
        tipDiv.textContent = "";
        return;
    }

    const parts = [];

    if (currentWordObject.caseSensitive) {
        parts.push("⚠️ 注意：此答案区分大小写。");
    }

    if (currentWordObject.tip) {
        parts.push(`💡 Tip: ${currentWordObject.tip}`);
    }

    tipDiv.textContent = parts.join(" ");
}

function getVariants() {
    if (!currentWordObject) return [];
    return currentWordObject.variants?.length
        ? currentWordObject.variants
        : [currentWordObject.word];
}

function selectDisplayVariant(input) {
    const variants = getVariants();
    if (!variants.length) return "";

    const normalizedInput = currentWordObject.caseSensitive
        ? input
        : input.toLocaleLowerCase("en");

    const prefixMatch = variants.find(variant => {
        const candidate = currentWordObject.caseSensitive
            ? variant
            : variant.toLocaleLowerCase("en");
        return candidate.startsWith(normalizedInput);
    });

    if (prefixMatch) return prefixMatch;

    return variants.find(variant => variant.length === input.length)
        || currentWordObject.word;
}

function insertExpectedSpaces(value, pattern) {
    let formatted = value;

    for (let index = 0; index < pattern.length; index += 1) {
        if (pattern[index] !== " ") continue;
        if (formatted.length <= index) continue;

        if (formatted[index] !== " ") {
            formatted = `${formatted.slice(0, index)} ${formatted.slice(index)}`;
        }
    }

    return formatted;
}

function getDisplayRows(pattern) {
    if (!pattern.includes(" ") || pattern.length <= MAX_CHARACTERS_PER_LINE) {
        return [{ text: pattern, startIndex: 0 }];
    }

    const words = pattern.split(" ");
    const rows = [];
    let startIndex = 0;

    words.forEach(word => {
        rows.push({ text: word, startIndex });
        startIndex += word.length + 1;
    });

    return rows;
}

function renderLetterBoxes(pattern, value) {
    letterBoxesDiv.innerHTML = "";

    const rows = getDisplayRows(pattern);

    rows.forEach(({ text, startIndex }) => {
        const row = document.createElement("div");
        row.className = "word-row";

        if (text.length >= 13) {
            row.classList.add("long-row");
        }

        [...text].forEach((character, localIndex) => {
            const patternIndex = startIndex + localIndex;
            const box = document.createElement("span");
            box.className = "letter-box";

            if (character === " ") {
                box.dataset.space = "true";
                box.textContent = value[patternIndex] === " "
                    || !value[patternIndex]
                    ? "·"
                    : value[patternIndex];
            } else {
                box.textContent = value[patternIndex] || "";
            }

            row.appendChild(box);
        });

        letterBoxesDiv.appendChild(row);
    });
}

function checkAnswer() {
    if (!currentWordObject || mode !== "check" || answeredCorrectly) return;

    const userAnswer = hiddenInput.value.trim();
    const variants = getVariants();
    const validLengths = [...new Set(variants.map(variant => variant.length))];

    // 长度不符的提交不算一次作答，否则空提交 / 少打一个字母都会拉低正确率
    if (!validLengths.includes(userAnswer.length)) {
        const lengthText = validLengths.length === 1
            ? `${validLengths[0]} 个字符`
            : `${validLengths.join(" 或 ")} 个字符`;

        setMessage(`请完整输入 ${lengthText}`, "error");
        hiddenInput.focus();
        return;
    }

    const firstAttempt = !hasAttemptedCurrent;

    if (firstAttempt) {
        totalAttempted += 1;
        hasAttemptedCurrent = true;
    }

    const matches = variants.some(variant =>
        currentWordObject.caseSensitive
            ? userAnswer === variant
            : userAnswer.toLocaleLowerCase("en")
                === variant.toLocaleLowerCase("en")
    );

    if (matches) {
        if (firstAttempt) {
            correctFirstAttempt += 1;
        }

        answeredCorrectly = true;
        translationDiv.textContent = currentWordObject.translation;
        setMessage("✅ 正确！", "success");

        mode = "next";
        actionBtn.textContent = currentWordIndex === filteredWords.length - 1
            ? "完成"
            : "下一个";

        hiddenInput.disabled = true;
        showAnswerBtn.disabled = true;
        actionBtn.focus();
    } else {
        setMessage("❌ 错误，再试一次", "error");
        hiddenInput.value = "";
        renderLetterBoxes(currentWordObject.word, "");
        hiddenInput.focus();
    }

    updateStats();
}

function revealAnswer() {
    if (!currentWordObject || showAnswerBtn.disabled) return;

    // 看答案也算作答过这个词（但不计入正确），
    // 否则一路点 Answer，正确率永远是 100%
    if (!hasAttemptedCurrent) {
        totalAttempted += 1;
        hasAttemptedCurrent = true;
    }

    updateStats();

    hiddenInput.value = currentWordObject.word;
    renderLetterBoxes(currentWordObject.word, currentWordObject.word);
    translationDiv.textContent = currentWordObject.translation;
    updateTip();
    setMessage(`答案：${getVariants().join(" / ")}`, "success");

    answeredCorrectly = true;
    mode = "next";
    hiddenInput.disabled = true;
    showAnswerBtn.disabled = true;
    actionBtn.textContent = currentWordIndex === filteredWords.length - 1
        ? "完成"
        : "下一个";
    actionBtn.focus();
}

function goToNextWord() {
    if (!filteredWords.length) return;

    if (currentWordIndex >= filteredWords.length - 1) {
        finishSession();
        return;
    }

    currentWordIndex += 1;
    loadWord(currentWordIndex);
}

function finishSession() {
    stopTimer();

    mode = "restart";
    hiddenInput.disabled = true;
    speakBtn.disabled = true;
    showAnswerBtn.disabled = true;
    actionBtn.disabled = false;
    actionBtn.textContent = "重新练习";

    setMessage(
        `🎉 本轮完成！共 ${filteredWords.length} 个词，用时 ${timerDisplay.textContent}。`,
        "success"
    );
}

function restartCurrentTheme() {
    if (!filteredWords.length || !currentTheme) return;

    shuffleArray(filteredWords);
    resetStats();
    resetTimer();
    currentWordIndex = 0;
    loadWord(0);
}

function clearWordDisplay() {
    cancelSynthesis();

    currentWordObject = null;
    filteredWords = [];
    currentWordIndex = 0;
    currentTheme = "";
    mode = "check";

    letterBoxesDiv.innerHTML = "";
    hiddenInput.value = "";
    translationDiv.textContent = "";
    tipDiv.textContent = "";
    setMessage("");
    wordCountSpan.textContent = "0";

    setInteractiveState(false);
}

function setInteractiveState(enabled) {
    actionBtn.disabled = !enabled;
    showAnswerBtn.disabled = !enabled;
    speakBtn.disabled = !enabled;
    hiddenInput.disabled = !enabled;
}

function setMessage(text, type = "") {
    messageDiv.textContent = text;
    messageDiv.classList.remove("error", "success");

    if (type) {
        messageDiv.classList.add(type);
    }
}

function resetStats() {
    correctFirstAttempt = 0;
    totalAttempted = 0;
    updateStats();
}

function updateStats() {
    correctSpan.textContent = String(correctFirstAttempt);
    totalSpan.textContent = String(totalAttempted);

    const accuracy = totalAttempted
        ? Math.round(correctFirstAttempt / totalAttempted * 100)
        : 0;

    accuracySpan.textContent = String(accuracy);
}

function updateWordCount() {
    wordCountSpan.textContent = String(filteredWords.length);
}

let timerStartedAt = null;

function startTimer() {
    if (timerRunning) return;

    timerRunning = true;
    timerStartedAt = Date.now() - timerSeconds * 1000;

    // 用时间戳推导秒数：标签页切到后台时 setInterval 会被浏览器节流，
    // 靠每秒累加会明显少算
    timerInterval = window.setInterval(() => {
        const next = Math.floor((Date.now() - timerStartedAt) / 1000);

        if (next === timerSeconds) return;

        timerSeconds = next;
        updateTimerDisplay();
    }, 250);
}

function stopTimer() {
    if (timerInterval !== null) {
        window.clearInterval(timerInterval);
    }

    timerInterval = null;
    timerRunning = false;
    timerStartedAt = null;
}

function resetTimer() {
    stopTimer();
    timerSeconds = 0;
    hasTypedInCurrentList = false;
    updateTimerDisplay();
}

function updateTimerDisplay() {
    const minutes = Math.floor(timerSeconds / 60);
    const seconds = timerSeconds % 60;

    timerDisplay.textContent =
        `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function shuffleArray(array) {
    for (let index = array.length - 1; index > 0; index -= 1) {
        const randomIndex = Math.floor(Math.random() * (index + 1));
        [array[index], array[randomIndex]] =
            [array[randomIndex], array[index]];
    }

    return array;
}

// ==================== SPEECH ====================
// Web Speech API 本身不产生声音，它只是调用系统里装的语音引擎，所以：
//   1. 不同设备拿到的语音列表差异极大，直接取 voices[0] 常会选到机械的
//      SAPI / eSpeak 语音，必须按质量排序后再挑。
//   2. 微信内置浏览器没有实现这个 API——安卓 X5 里连对象都不存在，
//      iOS WKWebView 有对象但经常空转（不报错、不出声）。后者只能靠
//      “调用后迟迟没有 onstart”来识别。
//   3. cancel() 与 speak() 必须留在同一个用户手势调用栈里，
//      一旦跨进 setTimeout，Safari / iOS 会静默丢弃这次朗读。

const SPEECH_RATE = 0.85;
const DEBUG_SPEECH = false;
const VOICE_RETRY_MS = 5 * 60 * 1000;

// 只有这类错误说明“这条语音本身不可用”，才值得拉黑；
// audio-busy / network 之类的瞬时错误与语音质量无关。
const FATAL_VOICE_ERRORS = ["voice-unavailable", "synthesis-failed"];

// 自然度较高的语音名称特征
const HIGH_QUALITY_HINTS = [
    "natural", "neural", "premium", "enhanced", "online",
    "google", "siri",
    "samantha", "alex", "ava", "allison", "susan", "karen", "moira", "tessa", "serena",
    "aria", "jenny", "guy", "emma", "michelle", "ana", "christopher",
    "eric", "roger", "steffan", "andrew", "brian", "sonia", "ryan", "libby",
];

// 已知机械、低质量或非目标语音
const LOW_QUALITY_HINTS = [
    "desktop", "compact", "sapi", "espeak", "e-speak",
    "festival", "flite", "pico", "speech dispatcher",
];

// macOS 上的趣味 / 老式语音，读英文单词效果很差
const LEGACY_OR_NOVELTY_HINTS = [
    "albert", "bad news", "bahh", "bells", "boing", "bubbles", "cellos",
    "deranged", "good news", "hologram", "hysterical", "jester", "pipe organ",
    "superstar", "trinoids", "whisper", "wobble", "zarvox",
    "fred", "junior", "kathy", "ralph", "princess", "agnes", "vicki", "bruce",
];

let rankedVoices = [];
let cachedVoiceList = [];
let voicesLoaded = false;
const failedVoices = new Map();   // voiceURI -> 失败时间戳，带过期避免瞬时错误永久拉黑
let speechSessionId = 0;
let speechUnavailableReported = false;

function speechIsSupported() {
    // 注意不能只用 "speechSynthesis" in window 判断：
    // 微信 X5 这类内核会让该属性“存在但为 undefined”，
    // 用 in 判断会放行，随后 .cancel() 直接抛 TypeError。
    return !!(window.speechSynthesis
        && typeof SpeechSynthesisUtterance !== "undefined");
}

function isWeChat() {
    return /MicroMessenger/i.test(navigator.userAgent);
}

function normalizeLang(lang) {
    return (lang || "").replace(/_/g, "-").toLowerCase();
}

function hasAnyHint(name, hints) {
    return hints.some(hint => name.includes(hint));
}

// 名称是子串匹配，所以像 "Morgan" 会命中 "organ"。
// 这种情况极少见，但一旦命中会把好语音误判成趣味语音，这里加白名单兜住。
const NAME_WHITELIST = ["morgan"];

function scoreVoice(voice) {
    const name = (voice.name || "").toLowerCase();
    const lang = normalizeLang(voice.lang);
    let score = 0;

    // 1. 语言：en-US 最佳，其他英语次之，非英语大幅降权
    if (lang === "en-us") {
        score += 100;
    } else if (/^en-(gb|au|ca|ie|nz|za|in|sg)$/.test(lang)) {
        score += 80;
    } else if (lang.startsWith("en")) {
        score += 60;
    } else {
        score -= 200;
    }

    const isLowQuality = hasAnyHint(name, LOW_QUALITY_HINTS);

    // 2. 本地引擎优先（无网络往返，首字延迟低）
    if (voice.localService === true) {
        if (!isLowQuality) score += 40;
    } else {
        score -= 30;
    }

    // 3. 名称关键词
    if (hasAnyHint(name, HIGH_QUALITY_HINTS)) score += 50;
    if (isLowQuality) score -= 60;

    if (!NAME_WHITELIST.includes(name)
        && hasAnyHint(name, LEGACY_OR_NOVELTY_HINTS)) {
        score -= 150;
    }

    // 4. 系统默认语音通常不是最好的
    if (voice.default) score -= 5;

    return score;
}

function rankEnglishVoices(voices) {
    return voices
        .filter(voice => normalizeLang(voice.lang).startsWith("en"))
        .map(voice => ({ voice, score: scoreVoice(voice) }))
        .sort((a, b) => b.score - a.score)
        .map(entry => entry.voice);
}

function refreshVoices() {
    if (!speechIsSupported()) return false;

    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return false; // Chrome 首次常返回空

    // 只要拿到过非空列表就算“已就绪”：即便没有英文语音，
    // 也不该每次朗读都重新排序一遍
    voicesLoaded = true;
    cachedVoiceList = voices;
    rankedVoices = rankEnglishVoices(voices);
    failedVoices.clear();

    if (DEBUG_SPEECH) {
        console.info(
            "[speech] ranked voices:",
            rankedVoices.map(v =>
                `${v.name} (${v.lang}${v.localService ? ", local" : ", cloud"})`
            )
        );
    }

    return true;
}

function isVoiceFailed(voiceURI) {
    if (!voiceURI) return false;

    const failedAt = failedVoices.get(voiceURI);
    if (failedAt === undefined) return false;

    if (Date.now() - failedAt > VOICE_RETRY_MS) {
        failedVoices.delete(voiceURI);
        return false;
    }

    return true;
}

function markVoiceFailed(voiceURI) {
    if (!voiceURI) return;

    failedVoices.set(voiceURI, Date.now());

    if (DEBUG_SPEECH) {
        console.warn("[speech] voice temporarily blacklisted:", voiceURI);
    }
}

// 在缓存的列表里重新匹配，避免直接用可能失效的旧引用
function resolveVoice() {
    const candidate = rankedVoices.find(voice => !isVoiceFailed(voice.voiceURI));
    if (!candidate) return null;

    return cachedVoiceList.find(v => v.voiceURI === candidate.voiceURI) || candidate;
}

function cancelSynthesis() {
    if (!speechIsSupported()) return;

    try {
        window.speechSynthesis.cancel();
    } catch (error) {
        // 忽略不同浏览器实现上的差异
    }
}

function showSpeechHint(kind) {
    // 万一只更新了 script.js 而没更新 index.html，这里也不该抛错
    if (!speechHintDiv || !speechHintText) return;

    const text = kind === "wechat"
        ? "微信内置浏览器不支持系统朗读。点右上角 ··· → 「在浏览器中打开」，就能听到发音。"
        : "当前浏览器不支持语音朗读，建议改用 Chrome / Edge / Safari 打开。";

    speechHintText.textContent = text;
    speechHintDiv.hidden = false;
}

// 确认这个环境真的发不出声，并给出可执行的下一步
function markSpeechUnavailable(kind) {
    speakBtn.classList.add("is-unavailable");

    if (speechUnavailableReported) return;

    speechUnavailableReported = true;
    showSpeechHint(kind || (isWeChat() ? "wechat" : "browser"));
}

function doSpeak(text, sessionId, attempt) {
    if (sessionId !== speechSessionId) return; // 已被新的朗读请求取代

    const synth = window.speechSynthesis;
    const voice = resolveVoice();

    const utterance = new SpeechSynthesisUtterance(text);

    if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
    } else {
        utterance.lang = "en-US";
    }

    utterance.rate = SPEECH_RATE;
    utterance.pitch = 1;
    utterance.volume = 1;

    let started = false;
    let failed = false;

    utterance.onstart = () => {
        started = true;

        // 能出声就说明环境没问题，之前的失败提示可以撤掉
        if (speechUnavailableReported) {
            speechUnavailableReported = false;
            speakBtn.classList.remove("is-unavailable");
            speechHintDiv.hidden = true;
        }
    };

    utterance.onerror = (event) => {
        failed = true;

        const reason = event.error;

        // 自己取消导致的中断不算失败
        if (reason === "interrupted" || reason === "canceled") return;

        if (DEBUG_SPEECH) {
            console.warn("[speech] utterance error:", reason, voice && voice.name);
        }

        if (reason === "not-allowed") {
            // 自动播放被拦是暂时的，点一下就恢复：不要锁死按钮，也不要常驻提示。
            // 首屏那次朗读没有用户手势，被拦属于正常现象，静默带过即可。
            if (userHasInteracted) {
                setMessage("浏览器拦截了自动朗读，点一下 🔊 重试。", "error");
            }
            return;
        }

        if (FATAL_VOICE_ERRORS.includes(reason)) {
            markVoiceFailed(voice && voice.voiceURI);

            if (attempt < 2 && sessionId === speechSessionId) {
                doSpeak(text, sessionId, attempt + 1);
            }
        }
    };

    // Chrome 在 paused 状态下 speak 可能无声，先恢复
    if (synth.paused) {
        try {
            synth.resume();
        } catch (error) {
            // 忽略实现差异
        }
    }

    synth.speak(utterance);

    // 微信 iOS 的典型表现：speak() 不报错，但永远不会 onstart。
    // 每次尝试给 700ms：没等到 onstart 就补一次；两次都没有就判定
    // “接口在、但发不出声”。注意不能拿 synth.speaking 当依据——
    // 伪实现里它同样会返回 true，只能以「有没有真的 onstart」为准。
    window.setTimeout(() => {
        if (started || failed || sessionId !== speechSessionId) return;

        if (attempt >= 2) {
            markSpeechUnavailable(isWeChat() ? "wechat" : "browser");
            return;
        }

        cancelSynthesis(); // 旧的那条可能卡在启动，先掐掉再补一次
        doSpeak(text, sessionId, attempt + 1);
    }, 700);
}

function speakWord(word) {
    if (!word) return;

    if (!speechIsSupported()) {
        markSpeechUnavailable(isWeChat() ? "wechat" : "browser");
        return;
    }

    const synth = window.speechSynthesis;

    // Chrome 首次 getVoices() 常返回空，主动试一次
    if (!voicesLoaded) {
        refreshVoices();
    }

    const sessionId = ++speechSessionId;

    // 只有真的有语音在播/排队时才 cancel；离线和 speak 都留在本调用栈里
    if (synth.speaking || synth.pending || synth.paused) {
        cancelSynthesis();
    }

    doSpeak(word, sessionId, 1);
}

function initSpeech() {
    if (!speechIsSupported()) {
        markSpeechUnavailable(isWeChat() ? "wechat" : "browser");
        return;
    }

    // Chrome / Edge 的语音列表是异步加载的，必须监听 voiceschanged
    window.speechSynthesis.onvoiceschanged = refreshVoices;
    refreshVoices();
}

// 语音列表可能在页面加载后才就绪，这里主动刷一次
initSpeech();
