// app.js (type="module")

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
    getAuth,
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    onAuthStateChanged,
    signOut,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
    getFirestore,
    doc,
    setDoc,
    getDoc,
    collection,
    getDocs,
    onSnapshot,
    serverTimestamp,
    query,
    where,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

/** =========================
 *  Firebase config
 *  ========================= */
const firebaseConfig = {
    apiKey: "AIzaSyDoQn2p5teEXpjWvFM8Bw_aMUkET7QYVdM",
    authDomain: "starmap-8e384.firebaseapp.com",
    projectId: "starmap-8e384",
    storageBucket: "starmap-8e384.firebasestorage.app",
    messagingSenderId: "969732414920",
    appId: "1:969732414920:web:003f6253ce7b405534b4fd",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = (s) => document.querySelector(s);

const EMOTIONS = {
    joy: { color: "#F6C445" },
    sad: { color: "#5A7CFF" },
    anger: { color: "#FF4D4D" },
    calm: { color: "#44D7A8" },
    anx: { color: "#B46BFF" },
};

const FADE_HALF_LIFE_MS = 1000 * 60 * 5;
const FADE_FLOOR = 0.10;

const HOLD_TICK_MS = 260;
const HIT_RADIUS = 18;

const EDGE_WIDTH_BASE = 6;
const EDGE_WIDTH_STEP = 1.6;
const EDGE_WIDTH_MAX = 18;

const EDGE_OP_BASE = 0.55;
const EDGE_OP_STEP = 0.08;
const EDGE_OP_MAX = 0.98;

const POINT_R_BASE = 5;
const POINT_R_STEP = 0.55;
const POINT_R_MAX = 14;

const loginView = $("#loginView");
const appView = $("#appView");
const nicknameEl = $("#nickname");
const pinEl = $("#pin");
const loginBtn = $("#loginBtn");
const loginHint = $("#loginHint");

const logoutBtn = $("#logoutBtn");
const userPill = $("#userPill");
const gpsStatus = $("#gpsStatus");

const mapToggleBtn = $("#mapToggleBtn");
const galleryBtn = $("#galleryBtn");
const recordBtn = $("#recordBtn");

const stage = $("#stage");
const drawSvg = $("#drawSvg");
const popup = $("#emotionPopup");

const drawer = $("#drawer");
const addRecordBtn = $("#addRecordBtn");
const drawerFoldBtn = $("#drawerFoldBtn");
const recordList = $("#recordList");
const publishToggle = $("#publishToggle");
const galleryBadge = $("#galleryBadge");

// ✅ Gallery Panel DOM
const galleryPanel = $("#galleryPanel");
const galleryGrid = $("#galleryGrid");
const galleryCloseBtn = $("#galleryCloseBtn");

if (
    !loginView || !appView || !nicknameEl || !pinEl || !loginBtn || !loginHint ||
    !logoutBtn || !userPill || !gpsStatus ||
    !mapToggleBtn || !galleryBtn || !recordBtn ||
    !stage || !drawSvg || !popup ||
    !drawer || !addRecordBtn || !drawerFoldBtn || !recordList || !publishToggle || !galleryBadge ||
    !galleryPanel || !galleryGrid || !galleryCloseBtn
) {
    console.error("필수 DOM 요소가 누락되었습니다. index.html의 id를 확인해 주세요.");
}

/** =========================
 *  Auth helpers (중요: 닉네임/비밀번호 처리)
 *  ========================= */

// 충돌을 줄이는 닉네임 정규화: 한글/영문/숫자/_/- 허용, 나머지는 _로 치환
function normalizeNickname(n) {
    return (n || "")
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_-]+/gu, "_")
        .replace(/_+/g, "_")
        .replace(/^_+|_+$/g, "");
}

// 닉네임을 Auth에서 쓰기 위한 이메일 형태로 변환
function nicknameToEmail(n) {
    const norm = normalizeNickname(n);
    return `${norm}@my-path-map.local`;
}

// Firebase Email/Password는 최소 6자 규칙이 있으므로, 4자리 PIN을 안전하게 변환
function pinToPassword(pin) {
    return `mpm-${pin}`; // 예: 1234 -> mpm-1234 (8자)
}

function showHint(msg) {
    loginHint.textContent = msg || "";
}

/** =========================
 *  State
 *  ========================= */
let map = null;
let tileLayer = null;
let userMarker = null;
let watchId = null;

let currentUser = null;
let nickname = null;

let drawerOpen = false;
let drawerFolded = false;
let recordMode = false;

let mapOff = false;

// ✅ gallery
let galleryMode = false;      // 전체 갤러리 모드 on/off
let galleryOpen = false;      // 패널 열림 상태
let galleryFocusUid = null;   // 특정 사람만 지도에 표시 (카드 클릭)

let pendingLatLng = null;
let popupOpen = false;

// 내 데이터
let records = [];
let activeRecordId = null;

// 갤러리 데이터
let publicUsers = [];
let unsubMyRecords = null;

// hold repeat
let isHolding = false;
let holdingPointId = null;
let holdInterval = null;
let holdAnimStart = 0;

// Firestore save debounce
let saveTimer = null;
let publishTimer = null;

/** =========================
 *  Login (중요: 에러 메시지 정확하게)
 *  ========================= */
loginBtn.addEventListener("click", async () => {
    const rawNick = (nicknameEl.value || "").trim();
    const pin = (pinEl.value || "").trim();

    if (!rawNick) return showHint("닉네임을 입력해 주세요.");
    if (!/^\d{4}$/.test(pin)) return showHint("비밀번호는 숫자 4자리로 입력해 주세요.");

    const norm = normalizeNickname(rawNick);
    if (!norm) return showHint("닉네임에 사용할 수 없는 문자가 포함되어 있습니다. 다른 닉네임을 입력해 주세요.");

    const email = nicknameToEmail(rawNick);
    const password = pinToPassword(pin);

    loginBtn.disabled = true;
    showHint("로그인 중입니다…");

    try {
        // 1) 먼저 로그인 시도
        await signInWithEmailAndPassword(auth, email, password);
        showHint("");
        return;
    } catch (e) {
        const code = e?.code || "";

        // 사용자 없음/자격증명 불일치 → 회원가입 시도
        // (브라우저/버전 따라 user-not-found 대신 invalid-credential로 오는 경우가 있어 함께 처리)
        if (code === "auth/user-not-found" || code === "auth/invalid-credential") {
            try {
                await createUserWithEmailAndPassword(auth, email, password);
                showHint("");
                return;
            } catch (e2) {
                const code2 = e2?.code || "";

                if (code2 === "auth/email-already-in-use") {
                    showHint("이미 등록된 닉네임입니다. 비밀번호를 다시 확인해 주세요.");
                } else if (code2 === "auth/weak-password") {
                    showHint("비밀번호가 너무 짧습니다. (시스템 설정 오류) 잠시 후 다시 시도해 주세요.");
                } else if (code2 === "auth/invalid-email") {
                    showHint("닉네임 형식이 올바르지 않습니다. 특수문자/공백을 줄여 주세요.");
                } else if (code2 === "auth/network-request-failed") {
                    showHint("네트워크 연결이 원활하지 않습니다. 인터넷 상태를 확인해 주세요.");
                } else {
                    showHint(`회원가입에 실패했습니다: ${code2 || "알 수 없는 오류"}`);
                }
                return;
            }
        }

        // 그 외 로그인 실패 사유
        if (code === "auth/wrong-password") {
            showHint("비밀번호가 올바르지 않습니다.");
        } else if (code === "auth/too-many-requests") {
            showHint("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.");
        } else if (code === "auth/network-request-failed") {
            showHint("네트워크 연결이 원활하지 않습니다. 인터넷 상태를 확인해 주세요.");
        } else if (code === "auth/invalid-api-key") {
            showHint("Firebase 설정(apiKey)이 올바르지 않습니다. 관리자에게 문의해 주세요.");
        } else {
            showHint(`로그인에 실패했습니다: ${code || "알 수 없는 오류"}`);
        }
    } finally {
        loginBtn.disabled = false;
    }
});

/** =========================
 *  Logout
 *  ========================= */
logoutBtn.addEventListener("click", async () => {
    if (unsubMyRecords) { unsubMyRecords(); unsubMyRecords = null; }
    stopGPS();
    await signOut(auth);
});

/** =========================
 *  Gallery helpers
 *  ========================= */
function openGalleryPanel() {
    galleryMode = true;
    galleryOpen = true;
    galleryFocusUid = null;

    galleryPanel.classList.remove("hidden");
    galleryBadge.classList.remove("hidden");
    galleryBadge.textContent = "갤러리 모드";

    // 갤러리 모드에서는 지도 OFF 강제
    if (!mapOff) {
        mapOff = true;
        mapToggleBtn.setAttribute("aria-pressed", "true");
        mapToggleBtn.textContent = "지도 켜기";
        stage.classList.add("map-off");
    }

    // 기록 모드/팝업/홀드 정리
    drawerOpen = false;
    recordBtn.setAttribute("aria-pressed", "false");
    drawer.classList.add("hidden");
    drawerFolded = false;
    drawer.classList.remove("folded");
    drawerFoldBtn.textContent = "^";

    updateRecordMode();
    closePopup();
    stopHold();
    render();
}

function closeGalleryAll() {
    galleryMode = false;
    galleryOpen = false;
    galleryFocusUid = null;

    galleryPanel.classList.add("hidden");
    galleryBadge.classList.add("hidden");
    drawSvg.innerHTML = "";

    publicUsers = [];
    render();
}

function backToGalleryGrid() {
    galleryFocusUid = null;
    galleryPanel.classList.remove("hidden");
    galleryBadge.textContent = "갤러리 모드";
    renderGalleryGrid();
    render();
}

// timestamp 안전 변환
function tsToDate(ts) {
    try {
        if (!ts) return null;
        if (typeof ts.toDate === "function") return ts.toDate();
        if (ts instanceof Date) return ts;
        return null;
    } catch {
        return null;
    }
}
function formatMaybeDate(ts) {
    const d = tsToDate(ts);
    if (!d) return "";
    const yy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yy}.${mm}.${dd}`;
}

// lat/lng -> 썸네일용 미니 SVG (Leaflet 없어도 보이게 정규화)
function renderSnapshotMiniSVG(snapshot, size = 140) {
    const pts = Array.isArray(snapshot?.points) ? snapshot.points : [];
    const eds = Array.isArray(snapshot?.edges) ? snapshot.edges : [];
    if (pts.length === 0) {
        return `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="0" width="${size}" height="${size}" rx="12" fill="rgba(0,0,0,.25)"/>
        </svg>`;
    }

    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const p of pts) {
        if (typeof p.lat !== "number" || typeof p.lng !== "number") continue;
        minLat = Math.min(minLat, p.lat);
        maxLat = Math.max(maxLat, p.lat);
        minLng = Math.min(minLng, p.lng);
        maxLng = Math.max(maxLng, p.lng);
    }

    const pad = 10;
    const w = size - pad * 2;
    const h = size - pad * 2;

    const dLat = Math.max(1e-9, maxLat - minLat);
    const dLng = Math.max(1e-9, maxLng - minLng);

    // 위도는 y축 반대라서 뒤집기
    const toXY = (lat, lng) => {
        const x = pad + ((lng - minLng) / dLng) * w;
        const y = pad + (1 - (lat - minLat) / dLat) * h;
        return { x, y };
    };

    const now = Date.now();
    const lines = [];
    for (const e of eds) {
        const a = pts.find(pp => pp.id === e.aId);
        const b = pts.find(pp => pp.id === e.bId);
        if (!a || !b) continue;

        const A = toXY(a.lat, a.lng);
        const B = toXY(b.lat, b.lng);

        const rep = b.repeatCount || 0;
        const f = fadeFactor(b.lastRepeatAt, now);
        const width = clamp(1.4, 5.8, 2.2 + rep * 0.25);
        const op = clamp(0.10, 0.85, (0.34 + rep * 0.03) * f);

        lines.push(`<line x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}" stroke="rgba(255,255,255,${op})" stroke-width="${width}" stroke-linecap="round"/>`);
    }

    const circles = [];
    for (const p of pts) {
        const P = toXY(p.lat, p.lng);
        const base = EMOTIONS[p.emotionKey]?.color || "#FFFFFF";
        const rep = p.repeatCount || 0;
        const f = fadeFactor(p.lastRepeatAt, now);
        const r = clamp(2.4, 7.2, 3.2 + rep * 0.25);
        const a = clamp(0.25, 0.95, (0.62 + rep * 0.02) * f);
        circles.push(`<circle cx="${P.x}" cy="${P.y}" r="${r}" fill="${hexToRgba(base, a)}"/>`);
    }

    return `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${size}" height="${size}" rx="12" fill="rgba(0,0,0,.22)"/>
      ${lines.join("")}
      ${circles.join("")}
    </svg>`;
}

function renderGalleryGrid() {
    galleryGrid.innerHTML = "";

    if (!publicUsers || publicUsers.length === 0) {
        galleryGrid.innerHTML = `
          <div style="padding:14px; color: rgba(255,255,255,.70); font-size:13px;">
            아직 공개된 기록이 없어. (누군가 <내 기록 공개>를 켜야 보여!)
          </div>`;
        return;
    }

    // 최신순 (serverTimestamp 들어온 것 우선)
    const sorted = [...publicUsers].sort((a, b) => {
        const at = a?.updatedAt?.toDate ? a.updatedAt.toDate().getTime() : 0;
        const bt = b?.updatedAt?.toDate ? b.updatedAt.toDate().getTime() : 0;
        return bt - at;
    });

    for (const u of sorted) {
        const snap = u.snapshot;

        const card = document.createElement("div");
        card.className = "gcard";
        card.type = "button";

        const top = document.createElement("div");
        top.className = "gcard-top";

        const name = document.createElement("div");
        name.className = "gname";
        name.textContent = u.nickname || "unknown";

        const date = document.createElement("div");
        date.className = "gdate";
        date.textContent = formatMaybeDate(u.updatedAt);

        top.appendChild(name);
        top.appendChild(date);

        const preview = document.createElement("div");
        preview.className = "gpreview";
        preview.innerHTML = renderSnapshotMiniSVG(snap, 140);

        card.appendChild(top);
        card.appendChild(preview);

        card.addEventListener("click", () => {
            // ✅ 사람(앨범) 선택 → 그 사람만 지도에 크게 보기
            galleryFocusUid = u.uid;
            galleryBadge.textContent = `갤러리 · ${u.nickname || "unknown"}`;

            // 패널은 숨기고(폰 느낌), 지도에 fit
            galleryPanel.classList.add("hidden");

            const pts = Array.isArray(snap?.points) ? snap.points : [];
            if (map && pts.length > 0) {
                const bounds = L.latLngBounds(pts.map(p => [p.lat, p.lng]));
                map.fitBounds(bounds, { padding: [60, 60] });
            }
            render();
        });

        galleryGrid.appendChild(card);
    }
}

/** =========================
 *  UI buttons
 *  ========================= */
mapToggleBtn.addEventListener("click", () => {
    mapOff = !mapOff;
    mapToggleBtn.setAttribute("aria-pressed", String(mapOff));
    mapToggleBtn.textContent = mapOff ? "지도 켜기" : "지도 끄기";
    stage.classList.toggle("map-off", mapOff);
});

galleryBtn.addEventListener("click", async () => {
    // 갤러리 열려있으면 닫기
    if (galleryOpen || galleryMode) {
        closeGalleryAll();
        galleryBtn.setAttribute("aria-pressed", "false");
        return;
    }

    galleryBtn.setAttribute("aria-pressed", "true");
    openGalleryPanel();
    await loadPublicUsers();
    renderGalleryGrid();
});

galleryCloseBtn.addEventListener("click", () => {
    // ✅ 사람만 보던 중이면: 목록으로 돌아가기
    if (galleryMode && galleryFocusUid) {
        backToGalleryGrid();
        return;
    }
    // ✅ 목록 보는 중이면: 완전 종료
    galleryBtn.setAttribute("aria-pressed", "false");
    closeGalleryAll();
});

recordBtn.addEventListener("click", () => {
    // 갤러리 중이면 기록 열기 전에 갤러리 닫기
    if (galleryMode) {
        galleryBtn.setAttribute("aria-pressed", "false");
        closeGalleryAll();
    }

    drawerOpen = !drawerOpen;
    recordBtn.setAttribute("aria-pressed", String(drawerOpen));
    drawer.classList.toggle("hidden", !drawerOpen);

    if (!drawerOpen) {
        drawerFolded = false;
        drawer.classList.remove("folded");
        drawerFoldBtn.textContent = "^";
    }

    updateRecordMode();
    closePopup();
    stopHold();
    render();
});

drawerFoldBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!drawerOpen) return;
    drawerFolded = !drawerFolded;
    drawer.classList.toggle("folded", drawerFolded);
    drawerFoldBtn.textContent = drawerFolded ? "v" : "^";
});

addRecordBtn.addEventListener("click", async () => {
    const name = prompt("기록 이름을 입력해 주세요.");
    if (!name) return;

    const rec = createRecord(name.trim());
    records.unshift(rec);
    activeRecordId = rec.id;

    renderRecordList();
    updateRecordMode();
    closePopup();
    stopHold();
    render();

    await saveAllMyRecords();
    if (publishToggle.checked) await publishMySnapshot();
});

publishToggle.addEventListener("change", async () => {
    await setMyPublish(publishToggle.checked);
    if (publishToggle.checked) await publishMySnapshot();
});

/** =========================
 *  Map
 *  ========================= */
function initMapIfNeeded() {
    if (map) return;

    const fallback = { lat: 37.5665, lng: 126.9780 };
    map = L.map("map", { zoomControl: false }).setView([fallback.lat, fallback.lng], 16);

    tileLayer = L.tileLayer(
        "https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png",
        { subdomains: "abcd", maxZoom: 20, attribution: "&copy; OpenStreetMap contributors &copy; CARTO" }
    ).addTo(map);

    map.on("move zoom resize", () => {
        resizeSvg();
        render();
    });

    startGPS();
}

function startGPS() {
    if (!navigator.geolocation) {
        gpsStatus.textContent = "GPS를 지원하지 않는 환경입니다.";
        return;
    }
    gpsStatus.textContent = "GPS 수신 중…";

    watchId = navigator.geolocation.watchPosition(
        (pos) => {
            const { latitude, longitude, accuracy } = pos.coords;
            gpsStatus.textContent = `GPS · ±${Math.round(accuracy)}m`;

            const latlng = [latitude, longitude];
            if (!userMarker) {
                userMarker = L.circleMarker(latlng, { radius: 7, weight: 2, opacity: 1, fillOpacity: 0.6 }).addTo(map);
                map.setView(latlng, 17);
            } else {
                userMarker.setLatLng(latlng);
            }
        },
        () => { gpsStatus.textContent = "GPS를 가져오지 못했습니다."; },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 12000 }
    );
}

function stopGPS() {
    if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    if (userMarker) { userMarker.remove(); userMarker = null; }
}

function lockMap() {
    if (!map) return;
    map.dragging.disable();
    map.scrollWheelZoom.disable();
    map.doubleClickZoom.disable();
    map.boxZoom.disable();
    map.keyboard.disable();
    if (map.tap) map.tap.disable();
    map.touchZoom.disable();
}

function unlockMap() {
    if (!map) return;
    map.dragging.enable();
    map.scrollWheelZoom.enable();
    map.doubleClickZoom.enable();
    map.boxZoom.enable();
    map.keyboard.enable();
    if (map.tap) map.tap.enable();
    map.touchZoom.enable();
}

/** =========================
 *  Record mode
 *  ========================= */
function updateRecordMode() {
    recordMode = drawerOpen && !!activeRecordId && !galleryMode;
    if (recordMode) lockMap();
    else unlockMap();
}

// 점 찍기 -> 감정 선택 팝업
stage.addEventListener("click", (e) => {
    if (!recordMode) return;
    if (isHolding) return;
    if (drawerOpen && drawer.contains(e.target)) return;
    if (popupOpen && popup.contains(e.target)) return;

    const latlng = map.mouseEventToLatLng(e);
    pendingLatLng = { lat: latlng.lat, lng: latlng.lng };
    openPopupAtLatLng(latlng);
});

popup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-emotion]");
    if (!btn) return;
    if (!pendingLatLng) return;

    const rec = getActiveRecord();
    if (!rec) return;

    commitPoint(rec, pendingLatLng.lat, pendingLatLng.lng, btn.dataset.emotion);

    pendingLatLng = null;
    closePopup();

    render();
    renderRecordList();

    queueSave();
    if (publishToggle.checked) queuePublish();
});

window.addEventListener("pointerdown", (e) => {
    if (!popupOpen) return;
    if (popup.contains(e.target)) return;
    if (drawerOpen && drawer.contains(e.target)) return;
    closePopup();
    pendingLatLng = null;
});

function openPopupAtLatLng(latlng) {
    const p = map.latLngToContainerPoint(latlng);
    popup.style.left = `${p.x}px`;
    popup.style.top = `${p.y}px`;
    popup.classList.remove("hidden");
    popupOpen = true;
}

function closePopup() {
    popup.classList.add("hidden");
    popupOpen = false;
}

/** =========================
 *  Hold to repeat
 *  ========================= */
stage.addEventListener("mousedown", (e) => {
    if (!recordMode) return;
    if (drawerOpen && drawer.contains(e.target)) return;
    if (popupOpen && popup.contains(e.target)) return;

    const rec = getActiveRecord();
    if (!rec) return;

    const hit = findNearestPoint(rec, e);
    if (!hit) return;

    isHolding = true;
    holdingPointId = hit.id;
    holdAnimStart = performance.now();

    clearInterval(holdInterval);
    holdInterval = setInterval(() => {
        const p = rec.points.find(pp => pp.id === holdingPointId);
        if (!p) return;
        p.repeatCount = (p.repeatCount || 0) + 1;
        p.lastRepeatAt = Date.now();
        render();
        queueSave();
        if (publishToggle.checked) queuePublish();
    }, HOLD_TICK_MS);

    requestAnimationFrame(tickHoldAnim);
});

stage.addEventListener("mouseup", stopHold);
stage.addEventListener("mouseleave", stopHold);

function tickHoldAnim() {
    if (!isHolding) return;
    render();
    requestAnimationFrame(tickHoldAnim);
}

function stopHold() {
    isHolding = false;
    holdingPointId = null;
    clearInterval(holdInterval);
    holdInterval = null;
}

/** =========================
 *  Data structures
 *  ========================= */
function createRecord(name) {
    return {
        id: randId(),
        name,
        createdAtISO: new Date().toISOString(),
        points: [],
        edges: [],
        lastPointId: null,
        nextPointId: 1,
    };
}

function getActiveRecord() {
    return records.find(r => r.id === activeRecordId) || null;
}

function commitPoint(rec, lat, lng, emotionKey) {
    const p = {
        id: rec.nextPointId++,
        lat, lng,
        emotionKey,
        repeatCount: 0,
        lastRepeatAt: 0,
    };
    rec.points.push(p);
    if (rec.lastPointId != null) rec.edges.push({ aId: rec.lastPointId, bId: p.id });
    rec.lastPointId = p.id;
}

function findNearestPoint(rec, mouseEvent) {
    const latlng = map.mouseEventToLatLng(mouseEvent);
    const target = map.latLngToContainerPoint(latlng);

    let best = null;
    let bestD = Infinity;
    for (const p of rec.points) {
        const pp = map.latLngToContainerPoint([p.lat, p.lng]);
        const d = Math.hypot(target.x - pp.x, target.y - pp.y);
        if (d < bestD) { bestD = d; best = p; }
    }
    return bestD <= HIT_RADIUS ? best : null;
}

function randId() {
    return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function formatDate(iso) {
    const d = new Date(iso);
    const yy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yy}.${mm}.${dd}`;
}

/** =========================
 *  Firestore paths
 *  ========================= */
function userDocRef(uid) {
    return doc(db, "users", uid);
}
function recordsDocRef(uid) {
    return doc(db, "users", uid, "private", "records");
}
function publicUserDocRef(uid) {
    return doc(db, "publicUsers", uid);
}

/** =========================
 *  Save/load
 *  ========================= */
async function ensureUserProfile(uid, nick) {
    const ref = userDocRef(uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
        await setDoc(ref, { nickname: nick, createdAt: serverTimestamp() }, { merge: true });
    } else {
        await setDoc(ref, { nickname: nick }, { merge: true });
    }
}

async function loadMyRecords(uid) {
    const ref = recordsDocRef(uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
        records = [];
        activeRecordId = null;
        return;
    }
    const data = snap.data();
    records = Array.isArray(data.records) ? data.records : [];
    activeRecordId = data.activeRecordId || records[0]?.id || null;
}

async function saveAllMyRecords() {
    if (!currentUser) return;
    const uid = currentUser.uid;
    const ref = recordsDocRef(uid);

    await setDoc(ref, {
        records,
        activeRecordId: activeRecordId || null,
        updatedAt: serverTimestamp(),
    }, { merge: true });
}

function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        saveAllMyRecords().catch(console.error);
    }, 450);
}

/** =========================
 *  Publish / Gallery
 *  ========================= */
async function setMyPublish(isPublic) {
    if (!currentUser) return;
    const uid = currentUser.uid;
    await setDoc(publicUserDocRef(uid), {
        uid,
        nickname,
        isPublic: !!isPublic,
        updatedAt: serverTimestamp(),
    }, { merge: true });

    if (isPublic) await publishMySnapshot();
}

function buildSnapshotForPublic() {
    const rec = getActiveRecord();
    if (!rec) return { points: [], edges: [] };

    return {
        recordName: rec.name,
        points: rec.points.map(p => ({
            id: p.id,
            lat: p.lat,
            lng: p.lng,
            emotionKey: p.emotionKey,
            repeatCount: p.repeatCount || 0,
            lastRepeatAt: p.lastRepeatAt || 0,
        })),
        edges: rec.edges.map(e => ({ aId: e.aId, bId: e.bId })),
    };
}

async function publishMySnapshot() {
    if (!currentUser) return;
    const uid = currentUser.uid;

    const snap = buildSnapshotForPublic();
    await setDoc(publicUserDocRef(uid), {
        uid,
        nickname,
        isPublic: true,
        snapshot: snap,
        updatedAt: serverTimestamp(),
    }, { merge: true });
}

function queuePublish() {
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => {
        publishMySnapshot().catch(console.error);
    }, 700);
}

// ✅ 공개된 것만(where) 가져오기: "데이터 있는데도 안보임" 많이 잡힘
async function loadPublicUsers() {
    try {
        const q = query(collection(db, "publicUsers"), where("isPublic", "==", true));
        const snaps = await getDocs(q);
        const list = [];
        snaps.forEach(d => {
            const v = d.data();
            if (v && v.isPublic && v.snapshot) list.push(v);
        });
        publicUsers = list;
    } catch (e) {
        console.error("loadPublicUsers 실패:", e);
        publicUsers = [];
    }
}

/** =========================
 *  Drawer list
 *  ========================= */
function renderRecordList() {
    recordList.innerHTML = "";

    records.forEach((r) => {
        const item = document.createElement("div");
        item.className = "record-item" + (r.id === activeRecordId ? " active" : "");

        const meta = document.createElement("div");
        meta.className = "record-meta";

        const nm = document.createElement("div");
        nm.className = "record-name";
        nm.textContent = r.name;

        const dt = document.createElement("div");
        dt.className = "record-date";
        dt.textContent = formatDate(r.createdAtISO);

        meta.appendChild(nm);
        meta.appendChild(dt);

        const trash = document.createElement("button");
        trash.className = "trash";
        trash.type = "button";
        trash.textContent = "🗑";
        trash.setAttribute("aria-label", "삭제");

        trash.addEventListener("click", async (ev) => {
            ev.stopPropagation();
            const ok = confirm(`"${r.name}" 기록을 삭제하시겠습니까?`);
            if (!ok) return;

            records = records.filter(x => x.id !== r.id);
            if (activeRecordId === r.id) activeRecordId = records[0]?.id ?? null;

            renderRecordList();
            updateRecordMode();
            closePopup();
            stopHold();
            render();

            await saveAllMyRecords();
            if (publishToggle.checked) await publishMySnapshot();
        });

        item.appendChild(meta);
        item.appendChild(trash);

        item.addEventListener("click", () => {
            activeRecordId = r.id;
            renderRecordList();
            updateRecordMode();
            closePopup();
            stopHold();
            render();
            queueSave();
            if (publishToggle.checked) queuePublish();
        });

        recordList.appendChild(item);
    });
}

/** =========================
 *  SVG render
 *  ========================= */
function resizeSvg() {
    const rect = stage.getBoundingClientRect();
    drawSvg.setAttribute("viewBox", `0 0 ${rect.width} ${rect.height}`);
    drawSvg.setAttribute("width", rect.width);
    drawSvg.setAttribute("height", rect.height);
}

window.addEventListener("resize", () => {
    resizeSvg();
    render();
});

function clamp(min, max, v) {
    return Math.max(min, Math.min(max, v));
}

function fadeFactor(lastAt, now) {
    if (!lastAt) return 0.5;
    const age = Math.max(0, now - lastAt);
    const k = Math.log(2) / FADE_HALF_LIFE_MS;
    const f = Math.exp(-k * age);
    return clamp(FADE_FLOOR, 1, f);
}

function hexToRgba(hex, a) {
    const h = hex.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
}

function latLngToScreen(lat, lng) {
    const p = map.latLngToContainerPoint([lat, lng]);
    return { x: p.x, y: p.y };
}

function render() {
    if (!map) return;

    // ✅ 갤러리 모드: (1) 사람 선택 전 = 지도 위에 안그림, (2) 사람 선택 후 = 그 사람만 그림
    if (galleryMode) {
        if (!galleryFocusUid) {
            drawSvg.innerHTML = "";
            return;
        }
        drawSvg.innerHTML = renderPublicSVG(galleryFocusUid);
        return;
    }

    if (!recordMode) {
        drawSvg.innerHTML = "";
        return;
    }

    const rec = getActiveRecord();
    if (!rec) {
        drawSvg.innerHTML = "";
        return;
    }

    const now = Date.now();
    const defs = [];
    const shapes = [];

    let holdPulse = 0;
    if (isHolding && holdAnimStart) {
        const t = (performance.now() - holdAnimStart) / 1000;
        holdPulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2.2);
    }

    // edges
    rec.edges.forEach((ed) => {
        const a = rec.points.find(p => p.id === ed.aId);
        const b = rec.points.find(p => p.id === ed.bId);
        if (!a || !b) return;

        const A = latLngToScreen(a.lat, a.lng);
        const B = latLngToScreen(b.lat, b.lng);

        const aColor = EMOTIONS[a.emotionKey]?.color || "#FFFFFF";
        const bColor = EMOTIONS[b.emotionKey]?.color || "#FFFFFF";

        const rep = b.repeatCount || 0;
        const f = fadeFactor(b.lastRepeatAt, now);

        let width = clamp(2, EDGE_WIDTH_MAX, EDGE_WIDTH_BASE + rep * EDGE_WIDTH_STEP);
        let opacity = clamp(0.10, EDGE_OP_MAX, (EDGE_OP_BASE + rep * EDGE_OP_STEP) * f);

        if (isHolding && holdingPointId === b.id) {
            width += holdPulse * 1.8;
            opacity = clamp(0.10, 0.99, opacity + holdPulse * 0.10);
        }

        const gid = `g_${rec.id}_${a.id}_${b.id}`;
        defs.push(`
      <linearGradient id="${gid}" gradientUnits="userSpaceOnUse"
        x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}">
        <stop offset="0%" stop-color="${aColor}"></stop>
        <stop offset="100%" stop-color="${bColor}"></stop>
      </linearGradient>
    `);

        shapes.push(`
      <line x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"
        stroke="url(#${gid})"
        stroke-width="${width}"
        stroke-linecap="round"
        opacity="${opacity}"></line>
    `);
    });

    // points
    rec.points.forEach((p) => {
        const P = latLngToScreen(p.lat, p.lng);

        const base = EMOTIONS[p.emotionKey]?.color || "#FFFFFF";
        const rep = p.repeatCount || 0;
        const f = fadeFactor(p.lastRepeatAt, now);

        let rCore = clamp(4.6, POINT_R_MAX, POINT_R_BASE + rep * POINT_R_STEP);
        let rRing = clamp(12, 24, 13 + rep * 0.8);

        let coreAlpha = clamp(0.18, 0.98, (0.60 + rep * 0.07) * f);
        let ringAlpha = clamp(0.05, 0.28, (0.12 + rep * 0.03) * f);

        if (isHolding && holdingPointId === p.id) {
            rCore += holdPulse * 2.2;
            rRing += holdPulse * 3.2;
            coreAlpha = clamp(0.18, 1.0, coreAlpha + holdPulse * 0.10);
        }

        shapes.push(`
      <circle cx="${P.x}" cy="${P.y}" r="${rCore}" fill="${hexToRgba(base, coreAlpha)}"></circle>
      <circle cx="${P.x}" cy="${P.y}" r="${rRing}" fill="${hexToRgba(base, ringAlpha)}"></circle>
    `);
    });

    drawSvg.innerHTML = `<defs>${defs.join("")}</defs>${shapes.join("")}`;
}

function renderPublicSVG(onlyUid = null) {
    const now = Date.now();
    const defs = [];
    const shapes = [];
    let gIndex = 0;

    for (const u of publicUsers) {
        if (onlyUid && u.uid !== onlyUid) continue;

        const snap = u.snapshot;
        if (!snap || !snap.points) continue;

        for (const ed of (snap.edges || [])) {
            const a = snap.points.find(p => p.id === ed.aId);
            const b = snap.points.find(p => p.id === ed.bId);
            if (!a || !b) continue;

            const A = latLngToScreen(a.lat, a.lng);
            const B = latLngToScreen(b.lat, b.lng);

            const aColor = EMOTIONS[a.emotionKey]?.color || "#FFFFFF";
            const bColor = EMOTIONS[b.emotionKey]?.color || "#FFFFFF";

            const rep = b.repeatCount || 0;
            const f = fadeFactor(b.lastRepeatAt, now);

            const width = clamp(2, EDGE_WIDTH_MAX, EDGE_WIDTH_BASE + rep * EDGE_WIDTH_STEP);
            const opacity = clamp(0.10, EDGE_OP_MAX, (EDGE_OP_BASE + rep * EDGE_OP_STEP) * f);

            const gid = `pg_${gIndex++}`;
            defs.push(`
        <linearGradient id="${gid}" gradientUnits="userSpaceOnUse"
          x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}">
          <stop offset="0%" stop-color="${aColor}"></stop>
          <stop offset="100%" stop-color="${bColor}"></stop>
        </linearGradient>
      `);

            shapes.push(`
        <line x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"
          stroke="url(#${gid})"
          stroke-width="${width}"
          stroke-linecap="round"
          opacity="${opacity}"></line>
      `);
        }

        for (const p of (snap.points || [])) {
            const P = latLngToScreen(p.lat, p.lng);
            const base = EMOTIONS[p.emotionKey]?.color || "#FFFFFF";
            const rep = p.repeatCount || 0;
            const f = fadeFactor(p.lastRepeatAt, now);

            const rCore = clamp(4.6, POINT_R_MAX, POINT_R_BASE + rep * POINT_R_STEP);
            const coreAlpha = clamp(0.18, 0.98, (0.60 + rep * 0.07) * f);

            shapes.push(`<circle cx="${P.x}" cy="${P.y}" r="${rCore}" fill="${hexToRgba(base, coreAlpha)}"></circle>`);
        }
    }

    return `<defs>${defs.join("")}</defs>${shapes.join("")}`;
}

/** =========================
 *  Auth state
 *  ========================= */
onAuthStateChanged(auth, async (user) => {
    currentUser = user;

    if (!user) {
        loginView.classList.remove("hidden");
        appView.classList.add("hidden");
        records = [];
        activeRecordId = null;
        publicUsers = [];
        drawerOpen = false;
        galleryMode = false;
        galleryOpen = false;
        galleryFocusUid = null;
        showHint("");
        return;
    }

    loginView.classList.add("hidden");
    appView.classList.remove("hidden");

    // 닉네임은 email 앞부분에서 복원(공백은 _로 치환했으므로 다시 공백으로만 표시)
    const email = user.email || "";
    nickname = (email.split("@")[0] || "user").replace(/_/g, " ");
    userPill.textContent = `👤 ${nickname}`;

    initMapIfNeeded();
    resizeSvg();

    await ensureUserProfile(user.uid, nickname);

    // publish 상태
    const pubSnap = await getDoc(publicUserDocRef(user.uid));
    const isPublic = pubSnap.exists() ? !!pubSnap.data().isPublic : false;
    publishToggle.checked = isPublic;

    await loadMyRecords(user.uid);

    if (records.length === 0) {
        const rec = createRecord("첫 기록");
        records = [rec];
        activeRecordId = rec.id;
        await saveAllMyRecords();
    }

    renderRecordList();
    updateRecordMode();
    render();

    if (unsubMyRecords) unsubMyRecords();
    unsubMyRecords = onSnapshot(recordsDocRef(user.uid), (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const nextRecords = Array.isArray(data.records) ? data.records : [];
        const nextActive = data.activeRecordId || nextRecords[0]?.id || null;

        if (!galleryMode) {
            records = nextRecords;
            activeRecordId = nextActive;
            renderRecordList();
            updateRecordMode();
            render();
        }
    });
});

// 1초마다 흐려짐 업데이트
setInterval(() => {
    if (recordMode || galleryMode) render();
}, 1000);
