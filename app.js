import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  createUserWithEmailAndPassword
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  where,
  getDocs,
  serverTimestamp,
  writeBatch,
  increment
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// ============================================================================
// 1. CONFIGURACIÓN DE FIREBASE (PROYECTO: fundacion-raziel-app)
// ============================================================================
const firebaseConfig = {
  apiKey: "AIzaSyDX9PVm-PVI3sbOvW2IqP71uKzAXep1eg8",
  authDomain: "fundacion-raziel-app.firebaseapp.com",
  projectId: "fundacion-raziel-app",
  storageBucket: "fundacion-raziel-app.firebasestorage.app",
  messagingSenderId: "536595462800",
  appId: "1:536595462800:web:43a3b04a0a8a5be20db615",
  measurementId: "G-FHH0145JSM"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager()
    })
  });
} catch (err) {
  console.warn("Iniciando Firestore en modo estándar:", err);
  db = getFirestore(app);
}

// ============================================================================
// 2. ESTADO GLOBAL DE LA APLICACIÓN
// ============================================================================
let currentUserProfile = null;
let activeOperator = null;
let allUsersList = [];
let medicamentosList = [];
let entregasList = [];
let jornadasList = [];
let cuotasList = [];
let pendingWritesCount = 0;

let brandConfig = {
  orgName: "Fundación Raziel",
  subtitle: "Sistema de Gestión Farmacéutica y Jornada Médica",
  footer: "Medicamento entregado de forma gratuita. Prohibida su venta.",
  logoBase64: "",
  jornadaActiva: "Jornada General"
};

// ============================================================================
// 3. UTILIDADES Y ENLACE SEGURO DE EVENTOS
// ============================================================================
function bindEvent(id, event, handler) {
  const el = document.getElementById(id);
  if (el) {
    el.addEventListener(event, handler);
  }
}

function esc(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeDocId(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "_");
}

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const colors = {
    success: "bg-emerald-700 text-white border-emerald-800",
    error: "bg-rose-700 text-white border-rose-800",
    warning: "bg-amber-600 text-white border-amber-700",
    info: "bg-slate-800 text-white border-slate-900"
  };
  const toast = document.createElement("div");
  toast.className = `px-4 py-3 rounded-xl shadow-lg border text-sm font-medium flex items-center gap-2 transition-all duration-300 ${colors[type] || colors.info}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("opacity-0", "translate-y-2");
    setTimeout(() => toast.remove(), 300);
  }, 3800);
}

function calculateAge(birthDateStr) {
  if (!birthDateStr) return null;
  const birth = new Date(birthDateStr);
  if (isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

function getExpirationStatus(caducidadStr) {
  if (!caducidadStr) return { code: "ok", label: "Vigente", badge: "bg-emerald-100 text-emerald-800" };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(caducidadStr + "T00:00:00");
  const diffDays = Math.ceil((exp - today) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return { code: "vencido", label: `Vencido (${caducidadStr})`, badge: "bg-rose-100 text-rose-800 border border-rose-200" };
  }
  if (diffDays <= 60) {
    return { code: "proximo", label: `Vence en ${diffDays}d`, badge: "bg-amber-100 text-amber-800 border border-amber-200" };
  }
  return { code: "ok", label: `Vence ${caducidadStr}`, badge: "bg-emerald-50 text-emerald-700 border border-emerald-200" };
}

function formatTimestamp(ts) {
  if (!ts) return "Sincronizando...";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  if (isNaN(d.getTime())) return "Fecha no disp.";
  return d.toLocaleString("es-VE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function generateReceiptCode() {
  const now = new Date();
  const ymd = now.toISOString().slice(2, 10).replace(/-/g, "");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `RZ-${ymd}-${rand}`;
}

// ============================================================================
// 4. MONITOR DE CONECTIVIDAD Y COLA OFFLINE
// ============================================================================
function updateNetworkUI() {
  const dot = document.getElementById("network-dot");
  const text = document.getElementById("network-text");
  const badge = document.getElementById("network-badge");
  const pendingBadge = document.getElementById("pending-sync-badge");
  const pendingCountEl = document.getElementById("pending-sync-count");

  if (!dot || !text || !badge) return;

  if (navigator.onLine) {
    dot.className = "w-2 h-2 rounded-full bg-emerald-400";
    text.textContent = "En Línea";
    badge.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-teal-800 text-teal-100 border border-teal-700";
  } else {
    dot.className = "w-2 h-2 rounded-full bg-amber-400 animate-pulse";
    text.textContent = "Modo Offline";
    badge.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-900/80 text-amber-200 border border-amber-700";
  }

  if (pendingBadge && pendingCountEl) {
    if (pendingWritesCount > 0) {
      pendingBadge.classList.remove("hidden");
      pendingCountEl.textContent = pendingWritesCount;
    } else {
      pendingBadge.classList.add("hidden");
    }
  }
}

window.addEventListener("online", () => {
  updateNetworkUI();
  showToast("Conexión restablecida. Sincronizando registros pendientes...", "success");
});

window.addEventListener("offline", () => {
  updateNetworkUI();
  showToast("Sin conexión a internet. Trabajando en modo local seguro.", "warning");
});

// ============================================================================
// 5. MARCA BLANCA Y MANIFIESTO PWA DINÁMICO
// ============================================================================
function updateDynamicManifest() {
  if (!brandConfig.logoBase64) return;
  const manifestObj = {
    name: `${brandConfig.orgName} - Gestión Médica`,
    short_name: brandConfig.orgName.slice(0, 15),
    start_url: "./index.html",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#0f766e",
    icons: [
      { src: brandConfig.logoBase64, sizes: "192x192", type: "image/png" },
      { src: brandConfig.logoBase64, sizes: "512x512", type: "image/png" }
    ]
  };
  const blob = new Blob([JSON.stringify(manifestObj)], { type: "application/manifest+json" });
  const manifestUrl = URL.createObjectURL(blob);
  const linkEl = document.getElementById("dynamic-manifest");
  if (linkEl) linkEl.href = manifestUrl;
}

function loadLocalBrandCache() {
  try {
    const saved = localStorage.getItem("raziel_brand_config");
    if (saved) brandConfig = { ...brandConfig, ...JSON.parse(saved) };
  } catch (e) {
    console.warn("No se pudo leer caché de marca:", e);
  }
  syncBrandUI();
}

function syncBrandUI() {
  document.title = `${brandConfig.orgName} | Sistema de Gestión Farmacéutica`;
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };

  setText("auth-title", brandConfig.orgName);
  setText("auth-subtitle", brandConfig.subtitle);
  setText("header-org-name", brandConfig.orgName);
  setText("header-jornada-text", brandConfig.jornadaActiva || "Sin jornada activa");

  setVal("cfg-org-name", brandConfig.orgName);
  setVal("cfg-subtitle", brandConfig.subtitle);
  setVal("cfg-footer", brandConfig.footer);

  const logos = [
    { img: "auth-logo", fallback: "auth-logo-fallback" },
    { img: "header-logo", fallback: "header-logo-fallback" }
  ];

  logos.forEach(({ img, fallback }) => {
    const imgEl = document.getElementById(img);
    const fbEl = document.getElementById(fallback);
    if (imgEl && fbEl && brandConfig.logoBase64) {
      imgEl.src = brandConfig.logoBase64;
      imgEl.classList.remove("hidden");
      fbEl.classList.add("hidden");
    }
  });

  const preview = document.getElementById("cfg-logo-preview");
  if (preview) {
    if (brandConfig.logoBase64) {
      preview.src = brandConfig.logoBase64;
      preview.classList.remove("hidden");
      updateDynamicManifest();
    } else {
      preview.classList.add("hidden");
    }
  }
}

bindEvent("cfg-logo-file", "change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const maxDim = 256;
      let w = img.width;
      let h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w > h) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
      }
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      brandConfig.logoBase64 = canvas.toDataURL("image/png");
      syncBrandUI();
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
});

bindEvent("btn-clear-logo", "click", () => {
  brandConfig.logoBase64 = "";
  const fileInput = document.getElementById("cfg-logo-file");
  if (fileInput) fileInput.value = "";
  syncBrandUI();
});

bindEvent("form-brand-config", "submit", async (e) => {
  e.preventDefault();
  if (!hasDeviceAdminAuth()) {
    return showToast("Requiere sesión principal de Administrador para guardar marca.", "error");
  }
  brandConfig.orgName = document.getElementById("cfg-org-name").value.trim() || "Fundación Raziel";
  brandConfig.subtitle = document.getElementById("cfg-subtitle").value.trim();
  brandConfig.footer = document.getElementById("cfg-footer").value.trim();

  localStorage.setItem("raziel_brand_config", JSON.stringify(brandConfig));
  syncBrandUI();

  try {
    await setDoc(doc(db, "configuracion", "marca"), brandConfig, { merge: true });
    showToast("Identidad visual guardada y sincronizada.", "success");
  } catch (err) {
    console.error(err);
    showToast("Guardado localmente (se sincronizará al conectar).", "warning");
  }
});

// ============================================================================
// 6. AUTENTICACIÓN, ROLES Y RELEVO RÁPIDO POR PIN
// ============================================================================
function getEffectiveOperator() {
  return activeOperator || currentUserProfile;
}

function hasDeviceAdminAuth() {
  return currentUserProfile?.role === "admin";
}

function isEffectiveAdmin() {
  return getEffectiveOperator()?.role === "admin" && hasDeviceAdminAuth();
}

function updateActiveOperatorUI() {
  const op = getEffectiveOperator();
  if (!op) return;
  const nameEl = document.getElementById("active-operator-name");
  const roleEl = document.getElementById("active-operator-role");
  if (nameEl) nameEl.textContent = op.nombre;
  if (roleEl) {
    const isSwitchAdminOnVolDevice = op.role === "admin" && !hasDeviceAdminAuth();
    roleEl.textContent = isSwitchAdminOnVolDevice
      ? "Admin (Solo Consulta)"
      : op.role === "admin"
        ? "Administrador"
        : "Voluntario";
  }

  const adminOnlyEls = [
    document.getElementById("nav-config"),
    document.getElementById("btn-toggle-lote-form")
  ];

  adminOnlyEls.forEach((el) => {
    if (!el) return;
    if (isEffectiveAdmin()) {
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  });

  const configView = document.getElementById("view-config");
  if (!isEffectiveAdmin() && configView && !configView.classList.contains("hidden")) {
    switchTab("entrega");
  }

  renderInventarioTable();
  renderHistorialTable();
}

bindEvent("form-login", "submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("login-email").value.trim();
  const pass = document.getElementById("login-password").value;
  const errBox = document.getElementById("auth-error");
  const btn = document.getElementById("btn-login");

  if (errBox) errBox.classList.add("hidden");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Verificando...";
  }

  try {
    await signInWithEmailAndPassword(auth, email, pass);
  } catch (err) {
    console.error("Error de autenticación:", err);
    if (errBox) {
      errBox.textContent = `No se pudo iniciar sesión (${err.code || "error"}): ${err.message}`;
      errBox.classList.remove("hidden");
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Ingresar al Sistema";
    }
  }
});

bindEvent("btn-logout", "click", async () => {
  localStorage.removeItem("raziel_active_operator");
  activeOperator = null;
  await signOut(auth);
});

onAuthStateChanged(auth, async (user) => {
  const authScreen = document.getElementById("auth-screen");
  const appShell = document.getElementById("app-shell");
  const errBox = document.getElementById("auth-error");

  if (!user) {
    currentUserProfile = null;
    activeOperator = null;
    if (authScreen) authScreen.classList.remove("hidden");
    if (appShell) appShell.classList.add("hidden");
    return;
  }

  try {
    const userRef = doc(db, "usuarios", user.uid);
    const snap = await getDoc(userRef);

    if (snap.exists()) {
      currentUserProfile = { uid: user.uid, ...snap.data() };
    } else {
      currentUserProfile = {
        uid: user.uid,
        nombre: user.email ? user.email.split("@")[0] : "Operador",
        email: user.email || "",
        role: "voluntario",
        pinOffline: "0000"
      };
      await setDoc(userRef, currentUserProfile);
    }

    const savedOp = localStorage.getItem("raziel_active_operator");
    if (savedOp) {
      try {
        activeOperator = JSON.parse(savedOp);
      } catch (_) {
        activeOperator = currentUserProfile;
      }
    } else {
      activeOperator = currentUserProfile;
    }

    if (authScreen) authScreen.classList.add("hidden");
    if (appShell) appShell.classList.remove("hidden");
    updateActiveOperatorUI();
    initRealtimeListeners();
  } catch (err) {
    console.error("Error conectando con Firestore:", err);
    if (errBox) {
      errBox.textContent = `Usuario autenticado, pero Firestore falló (${err.code || "firestore"}): ${err.message}. Verifica que la base de datos (default) esté creada y las reglas publicadas.`;
      errBox.classList.remove("hidden");
    }
    await signOut(auth);
  }
});

// Modal Relevo por PIN
bindEvent("btn-switch-operator", "click", () => {
  const select = document.getElementById("pin-user-select");
  if (!select) return;
  select.innerHTML = "";
  const list = allUsersList.length > 0 ? allUsersList : [currentUserProfile];
  list.forEach((u) => {
    if (!u) return;
    const opt = document.createElement("option");
    opt.value = u.uid;
    opt.textContent = `${u.nombre} (${u.role === "admin" ? "Admin" : "Voluntario"})`;
    select.appendChild(opt);
  });
  document.getElementById("pin-input").value = "";
  document.getElementById("pin-error").classList.add("hidden");
  document.getElementById("modal-pin").classList.remove("hidden");
});

bindEvent("btn-cancel-pin", "click", () => {
  document.getElementById("modal-pin").classList.add("hidden");
});

bindEvent("btn-confirm-pin", "click", () => {
  const selectedUid = document.getElementById("pin-user-select").value;
  const enteredPin = document.getElementById("pin-input").value.trim();
  const errEl = document.getElementById("pin-error");

  const list = allUsersList.length > 0 ? allUsersList : [currentUserProfile];
  const targetUser = list.find((u) => u && u.uid === selectedUid);

  if (!targetUser) return;
  if (String(targetUser.pinOffline) !== enteredPin) {
    errEl.classList.remove("hidden");
    return;
  }

  activeOperator = targetUser;
  localStorage.setItem("raziel_active_operator", JSON.stringify(targetUser));
  updateActiveOperatorUI();
  document.getElementById("modal-pin").classList.add("hidden");
  showToast(`Turno activo: ${targetUser.nombre}`, "success");
});

// ============================================================================
// 7. LISTENERS EN TIEMPO REAL (FIRESTORE)
// ============================================================================
let listenersInitialized = false;

function initRealtimeListeners() {
  if (listenersInitialized) return;
  listenersInitialized = true;

  onSnapshot(doc(db, "configuracion", "marca"), (snap) => {
    if (snap.exists()) {
      brandConfig = { ...brandConfig, ...snap.data() };
      localStorage.setItem("raziel_brand_config", JSON.stringify(brandConfig));
      syncBrandUI();
    }
  });

  const qMeds = query(collection(db, "medicamentos"), orderBy("nombre", "asc"));
  onSnapshot(qMeds, { includeMetadataChanges: true }, (snapshot) => {
    medicamentosList = [];
    let pending = 0;
    snapshot.forEach((docSnap) => {
      if (docSnap.metadata.hasPendingWrites) pending++;
      medicamentosList.push({ id: docSnap.id, ...docSnap.data() });
    });
    pendingWritesCount = pending;
    updateNetworkUI();
    renderInventarioTable();
    populateMedicamentoSelects();
    updateDashboardKPIs();
    renderCuotasList();
  });

  const qEntregas = query(collection(db, "entregas"), orderBy("fecha", "desc"), limit(500));
  onSnapshot(qEntregas, { includeMetadataChanges: true }, (snapshot) => {
    entregasList = [];
    snapshot.forEach((docSnap) => {
      entregasList.push({ id: docSnap.id, _pending: docSnap.metadata.hasPendingWrites, ...docSnap.data() });
    });
    renderHistorialTable();
    updateDashboardKPIs();
    renderCuotasList();
  });

  const qJornadas = query(collection(db, "jornadas"), orderBy("fecha", "desc"));
  onSnapshot(qJornadas, (snapshot) => {
    jornadasList = [];
    snapshot.forEach((d) => jornadasList.push({ id: d.id, ...d.data() }));
    renderJornadasList();
    populateJornadaFilter();
  });

  onSnapshot(collection(db, "cuotas"), (snapshot) => {
    cuotasList = [];
    snapshot.forEach((d) => cuotasList.push({ id: d.id, ...d.data() }));
    renderCuotasList();
  });

  onSnapshot(collection(db, "usuarios"), (snapshot) => {
    allUsersList = [];
    snapshot.forEach((d) => allUsersList.push({ uid: d.id, ...d.data() }));
    renderUsersList();
  });
}

// ============================================================================
// 8. NAVEGACIÓN POR PESTAÑAS
// ============================================================================
function switchTab(tabName) {
  const tabs = ["entrega", "inventario", "historial", "config"];
  tabs.forEach((t) => {
    const view = document.getElementById(`view-${t}`);
    const navBtn = document.getElementById(`nav-${t}`);
    if (view) {
      if (t === tabName) view.classList.remove("hidden");
      else view.classList.add("hidden");
    }
    if (navBtn) {
      if (t === tabName) {
        navBtn.className = "tab-btn active px-4 py-3 text-sm font-semibold border-b-2 border-teal-700 text-teal-800 whitespace-nowrap flex items-center gap-2";
      } else {
        navBtn.className = "tab-btn px-4 py-3 text-sm font-medium border-b-2 border-transparent text-slate-500 hover:text-slate-800 whitespace-nowrap flex items-center gap-2";
      }
    }
  });
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// ============================================================================
// 9. MÓDULO 1: ENTREGA DE MEDICAMENTOS Y VALIDACIÓN DE BENEFICIARIO
// ============================================================================
bindEvent("ben-nacimiento", "change", (e) => {
  const age = calculateAge(e.target.value);
  const display = document.getElementById("ben-edad-display");
  if (display) display.value = age !== null ? `${age} años` : "";
});

async function handleCedulaLookup() {
  const tipo = document.getElementById("ben-ced-tipo").value;
  const num = document.getElementById("ben-ced-num").value.trim().toUpperCase();
  if (!num) return showToast("Ingresa el número de cédula.", "warning");

  const fullCedula = `${tipo}-${num}`;
  const safeId = sanitizeDocId(fullCedula);
  const alertBox = document.getElementById("ben-history-alert");
  const alertText = document.getElementById("ben-history-text");

  try {
    const benSnap = await getDoc(doc(db, "beneficiarios", safeId));
    if (benSnap.exists()) {
      const b = benSnap.data();
      document.getElementById("ben-nombre").value = b.nombre || "";
      document.getElementById("ben-nacimiento").value = b.fechaNacimiento || "";
      const age = calculateAge(b.fechaNacimiento);
      document.getElementById("ben-edad-display").value = age !== null ? `${age} años` : "";
      document.getElementById("ben-telefono").value = b.telefono || "";
      document.getElementById("ben-sector").value = b.sector || "";
      document.getElementById("ben-patologia").value = b.patologia || "";
      showToast("Beneficiario encontrado y autocompletado.", "success");
    } else {
      showToast("Beneficiario nuevo. Completa sus datos.", "info");
    }

    const qPrev = query(
      collection(db, "entregas"),
      where("beneficiarioCedula", "==", fullCedula),
      limit(10)
    );
    const prevSnap = await getDocs(qPrev);
    const validPrev = [];
    prevSnap.forEach((d) => {
      const data = d.data();
      if (data.estado !== "anulada") validPrev.push(data);
    });

    if (validPrev.length > 0 && alertBox && alertText) {
      validPrev.sort((a, b) => (b.fecha?.seconds || 0) - (a.fecha?.seconds || 0));
      const last = validPrev[0];
      alertBox.classList.remove("hidden");
      alertText.textContent = `Este paciente ya recibió ${last.cantidadEntregada}x ${last.medicamentoNombre} (${formatTimestamp(last.fecha)}) en "${last.jornada || "Jornada"}".`;
    } else if (alertBox) {
      alertBox.classList.add("hidden");
    }
  } catch (err) {
    console.error("Error buscando cédula:", err);
    showToast("Búsqueda local completada.", "info");
  }
}

bindEvent("btn-buscar-ben", "click", handleCedulaLookup);
bindEvent("ben-ced-num", "blur", () => {
  if (document.getElementById("ben-ced-num").value.trim().length >= 5) {
    handleCedulaLookup();
  }
});

function populateMedicamentoSelects() {
  const entSelect = document.getElementById("ent-med-select");
  const cuotaSelect = document.getElementById("cuota-med-select");
  if (!entSelect || !cuotaSelect) return;
  const currentEntVal = entSelect.value;

  entSelect.innerHTML = `<option value="">-- Selecciona un medicamento con stock disponible --</option>`;
  cuotaSelect.innerHTML = `<option value="">-- Seleccionar Medicamento --</option>`;

  medicamentosList.forEach((m) => {
    const exp = getExpirationStatus(m.caducidad);
    const optCuota = document.createElement("option");
    optCuota.value = m.id;
    optCuota.textContent = `${m.nombre} ${m.concentracion || ""} (Lote: ${m.lote} | Disp: ${m.stockActual})`;
    cuotaSelect.appendChild(optCuota);

    if (m.stockActual > 0 && exp.code !== "vencido") {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = `${m.nombre} ${m.concentracion || ""} (${m.forma || ""}) — Stock: ${m.stockActual} | Lote: ${m.lote}`;
      entSelect.appendChild(opt);
    }
  });

  if (currentEntVal) entSelect.value = currentEntVal;
}

bindEvent("ent-med-select", "change", (e) => {
  const med = medicamentosList.find((m) => m.id === e.target.value);
  const infoEl = document.getElementById("ent-lote-info");
  const qtyInput = document.getElementById("ent-cantidad");

  if (!med) {
    if (infoEl) infoEl.textContent = "Selecciona un fármaco para ver detalles.";
    if (qtyInput) qtyInput.removeAttribute("max");
    return;
  }

  const exp = getExpirationStatus(med.caducidad);
  if (infoEl) {
    infoEl.textContent = `Principio activo: ${med.principioActivo || "N/A"} | Caducidad: ${med.caducidad || "N/A"} (${exp.label}) | Disponible: ${med.stockActual}`;
  }
  if (qtyInput) {
    qtyInput.max = med.stockActual;
    if (Number(qtyInput.value) > med.stockActual) qtyInput.value = med.stockActual;
  }
});

bindEvent("form-entrega", "submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-submit-entrega");

  const tipo = document.getElementById("ben-ced-tipo").value;
  const num = document.getElementById("ben-ced-num").value.trim().toUpperCase();
  const fullCedula = `${tipo}-${num}`;
  const safeCedulaId = sanitizeDocId(fullCedula);
  const nombre = document.getElementById("ben-nombre").value.trim();
  const nacimiento = document.getElementById("ben-nacimiento").value;
  const edad = calculateAge(nacimiento);
  const telefono = document.getElementById("ben-telefono").value.trim();
  const sector = document.getElementById("ben-sector").value.trim();
  const patologia = document.getElementById("ben-patologia").value.trim();
  const tieneReceta = document.getElementById("ben-receta").checked;

  const medId = document.getElementById("ent-med-select").value;
  const cantidad = parseInt(document.getElementById("ent-cantidad").value, 10);
  const posologia = document.getElementById("ent-posologia").value.trim();
  const observaciones = document.getElementById("ent-observaciones").value.trim();

  if (!num || !nombre || !medId || !cantidad || cantidad <= 0) {
    return showToast("Completa todos los campos obligatorios.", "error");
  }

  const med = medicamentosList.find((m) => m.id === medId);
  if (!med) return showToast("Medicamento no encontrado.", "error");
  if (cantidad > med.stockActual) {
    return showToast(`Stock insuficiente. Solo quedan ${med.stockActual} unidades.`, "error");
  }
  if (getExpirationStatus(med.caducidad).code === "vencido") {
    return showToast("No se puede dispensar un lote vencido.", "error");
  }

  btn.disabled = true;
  btn.textContent = "Procesando entrega...";

  const op = getEffectiveOperator();
  const codigoActa = generateReceiptCode();
  const batch = writeBatch(db);

  const benRef = doc(db, "beneficiarios", safeCedulaId);
  batch.set(
    benRef,
    {
      cedula: fullCedula,
      nombre,
      fechaNacimiento: nacimiento || "",
      edad: edad !== null ? edad : null,
      telefono,
      sector,
      patologia,
      ultimaAtencion: serverTimestamp()
    },
    { merge: true }
  );

  const medRef = doc(db, "medicamentos", med.id);
  batch.update(medRef, {
    stockActual: increment(-cantidad),
    updatedAt: serverTimestamp()
  });

  const entregaRef = doc(collection(db, "entregas"));
  const entregaData = {
    codigoActa,
    jornada: brandConfig.jornadaActiva || "Jornada General",
    beneficiarioCedula: fullCedula,
    beneficiarioNombre: nombre,
    beneficiarioEdad: edad !== null ? edad : "N/A",
    beneficiarioTelefono: telefono,
    beneficiarioSector: sector,
    beneficiarioPatologia: patologia,
    tieneReceta,
    medicamentoId: med.id,
    medicamentoNombre: med.nombre,
    medicamentoConcentracion: med.concentracion || "",
    medicamentoForma: med.forma || "",
    lote: med.lote,
    cantidadEntregada: cantidad,
    posologia,
    observaciones,
    operadorUid: op.uid,
    operadorNombre: op.nombre,
    estado: "completada",
    fecha: serverTimestamp()
  };
  batch.set(entregaRef, entregaData);

  try {
    await batch.commit();
    showToast(`Entrega ${codigoActa} registrada exitosamente.`, "success");

    openReceiptModal({
      ...entregaData,
      fechaTexto: new Date().toLocaleString("es-VE")
    });

    document.getElementById("form-entrega").reset();
    document.getElementById("ben-ced-num").value = "";
    document.getElementById("ben-nombre").value = "";
    document.getElementById("ben-nacimiento").value = "";
    document.getElementById("ben-edad-display").value = "";
    document.getElementById("ben-telefono").value = "";
    document.getElementById("ben-sector").value = "";
    document.getElementById("ben-patologia").value = "";
    document.getElementById("ben-receta").checked = false;
    document.getElementById("ben-history-alert").classList.add("hidden");
    document.getElementById("ent-lote-info").textContent = "Selecciona un fármaco para ver detalles.";
  } catch (err) {
    console.error("Error en entrega:", err);
    showToast("Error al registrar entrega. Verifica permisos o stock.", "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i data-lucide="check-circle" class="w-5 h-5"></i> Confirmar Entrega y Generar Comprobante`;
    if (window.lucide) lucide.createIcons();
  }
});

// ============================================================================
// 10. MÓDULO 2: INVENTARIO DE MEDICAMENTOS Y LOTES
// ============================================================================
bindEvent("btn-toggle-lote-form", "click", () => {
  const card = document.getElementById("card-new-lote");
  if (card) card.classList.toggle("hidden");
  const recInput = document.getElementById("lote-recepcion");
  if (recInput) recInput.value = new Date().toISOString().split("T")[0];
});

bindEvent("form-new-lote", "submit", async (e) => {
  e.preventDefault();
  if (!isEffectiveAdmin()) {
    return showToast("Requiere sesión principal de Administrador para cargar lotes.", "error");
  }

  const nombre = document.getElementById("lote-nombre").value.trim();
  const principioActivo = document.getElementById("lote-principio").value.trim();
  const forma = document.getElementById("lote-forma").value;
  const concentracion = document.getElementById("lote-concentracion").value.trim();
  const categoria = document.getElementById("lote-categoria").value;
  const lote = document.getElementById("lote-codigo").value.trim().toUpperCase();
  const caducidad = document.getElementById("lote-caducidad").value;
  const cantidad = parseInt(document.getElementById("lote-cantidad").value, 10);
  const donante = document.getElementById("lote-donante").value.trim();
  const fechaRecepcion = document.getElementById("lote-recepcion").value;

  try {
    await addDoc(collection(db, "medicamentos"), {
      nombre,
      principioActivo,
      forma,
      concentracion,
      categoria,
      lote,
      caducidad,
      stockInicial: cantidad,
      stockActual: cantidad,
      donante,
      fechaRecepcion,
      creadoPor: getEffectiveOperator().nombre,
      createdAt: serverTimestamp()
    });
    showToast(`Lote ${lote} de ${nombre} agregado al inventario.`, "success");
    e.target.reset();
    document.getElementById("lote-recepcion").value = new Date().toISOString().split("T")[0];
    document.getElementById("card-new-lote").classList.add("hidden");
  } catch (err) {
    console.error(err);
    showToast("Error al guardar lote en inventario.", "error");
  }
});

function updateDashboardKPIs() {
  let totalUnidades = 0;
  let alertasVencimiento = 0;

  medicamentosList.forEach((m) => {
    totalUnidades += Number(m.stockActual || 0);
    const exp = getExpirationStatus(m.caducidad);
    if (m.stockActual > 0 && (exp.code === "vencido" || exp.code === "proximo")) {
      alertasVencimiento++;
    }
  });

  const validEntregas = entregasList.filter((e) => e.estado !== "anulada");
  const todayStr = new Date().toISOString().slice(0, 10);
  const entregasHoy = validEntregas.filter((e) => {
    if (!e.fecha) return true;
    const d = e.fecha.toDate ? e.fecha.toDate() : new Date(e.fecha);
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === todayStr;
  });

  const uniqueCedulas = new Set(validEntregas.map((e) => e.beneficiarioCedula));

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setText("kpi-total-cajas", totalUnidades);
  setText("kpi-por-vencer", alertasVencimiento);
  setText("kpi-entregas-hoy", entregasHoy.length);
  setText("kpi-beneficiarios", uniqueCedulas.size);
}

function renderInventarioTable() {
  const tbody = document.getElementById("inv-table-body");
  if (!tbody) return;
  const search = (document.getElementById("inv-search")?.value || "").trim().toLowerCase();
  const catFilter = document.getElementById("inv-filter-cat")?.value || "";
  const statusFilter = document.getElementById("inv-filter-status")?.value || "";

  const filtered = medicamentosList.filter((m) => {
    const matchText =
      (m.nombre || "").toLowerCase().includes(search) ||
      (m.principioActivo || "").toLowerCase().includes(search) ||
      (m.lote || "").toLowerCase().includes(search);
    if (!matchText) return false;
    if (catFilter && m.categoria !== catFilter) return false;

    const exp = getExpirationStatus(m.caducidad);
    if (statusFilter === "disponible" && (m.stockActual <= 0 || exp.code === "vencido")) return false;
    if (statusFilter === "bajo" && (m.stockActual <= 0 || m.stockActual > 5)) return false;
    if (statusFilter === "vencimiento" && exp.code === "ok") return false;
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-8 text-center text-slate-400">No hay medicamentos que coincidan con el filtro.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((m) => {
      const exp = getExpirationStatus(m.caducidad);
      const stockClass =
        m.stockActual === 0
          ? "bg-slate-200 text-slate-600"
          : m.stockActual <= 5
            ? "bg-amber-100 text-amber-800 border border-amber-300"
            : "bg-teal-100 text-teal-800";

      const deleteBtn = isEffectiveAdmin()
        ? `<button onclick="deleteMedicamento('${esc(m.id)}', '${esc(m.nombre)}')" class="text-xs text-rose-600 hover:underline font-medium">Eliminar</button>`
        : `<span class="text-xs text-slate-400">Solo lectura</span>`;

      return `
        <tr class="hover:bg-slate-50 transition">
          <td class="px-4 py-3">
            <div class="font-semibold text-slate-800">${esc(m.nombre)} ${esc(m.concentracion)}</div>
            <div class="text-xs text-slate-500">${esc(m.principioActivo || "Sin principio activo")} • ${esc(m.forma || "")}</div>
          </td>
          <td class="px-4 py-3 text-xs text-slate-600">${esc(m.categoria || "General")}</td>
          <td class="px-4 py-3">
            <div class="font-mono text-xs font-semibold text-slate-700">${esc(m.lote)}</div>
            <div class="text-[11px] text-slate-400">Donante: ${esc(m.donante || "N/A")}</div>
          </td>
          <td class="px-4 py-3">
            <span class="px-2 py-0.5 rounded-full text-xs font-medium ${exp.badge}">${esc(exp.label)}</span>
          </td>
          <td class="px-4 py-3 text-center">
            <span class="px-2.5 py-1 rounded-lg text-xs font-bold ${stockClass}">${esc(m.stockActual)} / ${esc(m.stockInicial)}</span>
          </td>
          <td class="px-4 py-3 text-right">${deleteBtn}</td>
        </tr>
      `;
    })
    .join("");
}

window.deleteMedicamento = async (id, nombre) => {
  if (!isEffectiveAdmin()) return;
  if (!confirm(`¿Seguro que deseas eliminar el lote de "${nombre}" del inventario?`)) return;
  try {
    await deleteDoc(doc(db, "medicamentos", id));
    showToast("Lote eliminado del inventario.", "info");
  } catch (err) {
    showToast("No se pudo eliminar el lote.", "error");
  }
};

["inv-search", "inv-filter-cat", "inv-filter-status"].forEach((id) => {
  bindEvent(id, "input", renderInventarioTable);
  bindEvent(id, "change", renderInventarioTable);
});

// ============================================================================
// 11. MÓDULO 3: HISTORIAL, ANULACIÓN Y EXPORTACIÓN (EXCEL Y PDF)
// ============================================================================
function populateJornadaFilter() {
  const select = document.getElementById("hist-filter-jornada");
  if (!select) return;
  const current = select.value;
  const names = new Set(jornadasList.map((j) => j.nombre));
  entregasList.forEach((e) => {
    if (e.jornada) names.add(e.jornada);
  });

  select.innerHTML = `<option value="">Todas las Jornadas</option>`;
  names.forEach((n) => {
    const opt = document.createElement("option");
    opt.value = n;
    opt.textContent = n;
    select.appendChild(opt);
  });
  select.value = current;
}

function getFilteredEntregas() {
  const jornadaFilter = document.getElementById("hist-filter-jornada")?.value || "";
  const search = (document.getElementById("hist-search")?.value || "").trim().toLowerCase();

  return entregasList.filter((e) => {
    if (jornadaFilter && e.jornada !== jornadaFilter) return false;
    if (!search) return true;
    return (
      (e.beneficiarioNombre || "").toLowerCase().includes(search) ||
      (e.beneficiarioCedula || "").toLowerCase().includes(search) ||
      (e.medicamentoNombre || "").toLowerCase().includes(search) ||
      (e.codigoActa || "").toLowerCase().includes(search)
    );
  });
}

function renderHistorialTable() {
  const tbody = document.getElementById("hist-table-body");
  if (!tbody) return;
  const list = getFilteredEntregas();

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-8 text-center text-slate-400">No se encontraron entregas registradas.</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map((e) => {
      const isAnnulled = e.estado === "anulada";
      const rowStyle = isAnnulled ? "bg-rose-50/60 opacity-75" : "hover:bg-slate-50";
      const statusBadge = isAnnulled
        ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700">ANULADA</span>`
        : e._pending
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700">Pendiente Sync</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700">Entregado</span>`;

      const annulAction =
        !isAnnulled && isEffectiveAdmin()
          ? `<button onclick="openAnnulModal('${esc(e.id)}', '${esc(e.codigoActa)} - ${esc(e.beneficiarioNombre)}')" class="text-xs text-rose-600 hover:underline font-medium ml-2">Anular</button>`
          : "";

      return `
        <tr class="${rowStyle} transition">
          <td class="px-4 py-3">
            <div class="font-mono text-xs font-bold text-slate-800">${esc(e.codigoActa || e.id.slice(0, 8))}</div>
            <div class="text-[11px] text-slate-500">${esc(formatTimestamp(e.fecha))}</div>
            <div class="text-[10px] text-teal-700 font-medium">${esc(e.jornada || "")}</div>
          </td>
          <td class="px-4 py-3">
            <div class="font-semibold text-slate-800">${esc(e.beneficiarioNombre)}</div>
            <div class="text-xs text-slate-500">${esc(e.beneficiarioCedula)} • ${esc(e.beneficiarioSector || "Sin sector")}</div>
          </td>
          <td class="px-4 py-3">
            <div class="font-medium text-slate-800">${esc(e.medicamentoNombre)} ${esc(e.medicamentoConcentracion || "")}</div>
            <div class="text-xs text-slate-500">Cant: <b>${esc(e.cantidadEntregada)}</b> • Lote: ${esc(e.lote)}</div>
          </td>
          <td class="px-4 py-3 text-xs text-slate-600">${esc(e.operadorNombre || "N/A")}</td>
          <td class="px-4 py-3 text-center">
            ${statusBadge}
            ${isAnnulled && e.motivoAnulacion ? `<div class="text-[10px] text-rose-600 mt-1">${esc(e.motivoAnulacion)}</div>` : ""}
          </td>
          <td class="px-4 py-3 text-right whitespace-nowrap">
            <button onclick="reprintReceipt('${esc(e.id)}')" class="text-xs text-teal-700 hover:underline font-semibold">Comprobante</button>
            ${annulAction}
          </td>
        </tr>
      `;
    })
    .join("");
}

["hist-filter-jornada", "hist-search"].forEach((id) => {
  bindEvent(id, "input", renderHistorialTable);
  bindEvent(id, "change", renderHistorialTable);
});

window.openAnnulModal = (id, desc) => {
  document.getElementById("annul-entrega-id").value = id;
  document.getElementById("annul-entrega-desc").textContent = desc;
  document.getElementById("annul-motivo").value = "";
  document.getElementById("modal-annul").classList.remove("hidden");
};

bindEvent("btn-cancel-annul", "click", () => {
  document.getElementById("modal-annul").classList.add("hidden");
});

bindEvent("btn-confirm-annul", "click", async () => {
  if (!isEffectiveAdmin()) {
    return showToast("Requiere sesión principal de Administrador para anular.", "error");
  }
  const id = document.getElementById("annul-entrega-id").value;
  const motivo = document.getElementById("annul-motivo").value.trim();
  if (!motivo) return showToast("Indica el motivo de la anulación.", "warning");

  const entrega = entregasList.find((e) => e.id === id);
  if (!entrega || entrega.estado === "anulada") return;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "entregas", id), {
      estado: "anulada",
      motivoAnulacion: motivo,
      anuladoPor: getEffectiveOperator().nombre,
      fechaAnulacion: serverTimestamp()
    });

    const medExists = medicamentosList.some((m) => m.id === entrega.medicamentoId);
    if (medExists) {
      batch.update(doc(db, "medicamentos", entrega.medicamentoId), {
        stockActual: increment(Number(entrega.cantidadEntregada || 0))
      });
    }

    await batch.commit();
    document.getElementById("modal-annul").classList.add("hidden");
    showToast("Entrega anulada y stock reintegrado al inventario.", "success");
  } catch (err) {
    console.error(err);
    showToast("Error al anular entrega.", "error");
  }
});

// ============================================================================
// 12. COMPROBANTE INDIVIDUAL (MODAL, IMPRESIÓN Y WHATSAPP)
// ============================================================================
let currentReceiptData = null;

function openReceiptModal(data) {
  currentReceiptData = data;
  document.getElementById("rec-org-name").textContent = brandConfig.orgName;
  document.getElementById("rec-subtitle").textContent = brandConfig.subtitle;
  document.getElementById("rec-footer").textContent = brandConfig.footer;

  const recLogo = document.getElementById("rec-logo");
  if (recLogo && brandConfig.logoBase64) {
    recLogo.src = brandConfig.logoBase64;
    recLogo.classList.remove("hidden");
  }

  document.getElementById("rec-id").textContent = data.codigoActa || "N/A";
  document.getElementById("rec-fecha").textContent = data.fechaTexto || formatTimestamp(data.fecha);
  document.getElementById("rec-jornada").textContent = data.jornada || brandConfig.jornadaActiva;
  document.getElementById("rec-ben-nombre").textContent = data.beneficiarioNombre;
  document.getElementById("rec-ben-cedula").textContent = data.beneficiarioCedula;
  document.getElementById("rec-ben-edad").textContent = data.beneficiarioEdad !== "N/A" ? `${data.beneficiarioEdad} años` : "N/A";
  document.getElementById("rec-ben-sector").textContent = data.beneficiarioSector || "N/A";
  document.getElementById("rec-ben-patologia").textContent = data.beneficiarioPatologia || "N/A";
  document.getElementById("rec-med-nombre").textContent = `${data.medicamentoNombre} ${data.medicamentoConcentracion || ""}`;
  document.getElementById("rec-med-detalle").textContent = `Forma: ${data.medicamentoForma || "N/A"} | Lote: ${data.lote}`;
  document.getElementById("rec-cantidad").textContent = `${data.cantidadEntregada} unidad(es)`;
  document.getElementById("rec-posologia").textContent = data.posologia || "Según indicación médica";
  document.getElementById("rec-operador").textContent = data.operadorNombre || "N/A";

  document.getElementById("modal-receipt").classList.remove("hidden");
}

window.reprintReceipt = (id) => {
  const e = entregasList.find((item) => item.id === id);
  if (!e) return;
  openReceiptModal(e);
};

bindEvent("btn-close-receipt", "click", () => {
  document.getElementById("modal-receipt").classList.add("hidden");
});

bindEvent("btn-print-receipt", "click", () => {
  window.print();
});

bindEvent("btn-whatsapp-receipt", "click", () => {
  if (!currentReceiptData) return;
  const d = currentReceiptData;
  const text = [
    `*${brandConfig.orgName.toUpperCase()}*`,
    `_Comprobante de Entrega Gratuita_`,
    `Acta: *${d.codigoActa}*`,
    `Jornada: ${d.jornada}`,
    `Beneficiario: *${d.beneficiarioNombre}* (${d.beneficiarioCedula})`,
    `Medicamento: *${d.medicamentoNombre} ${d.medicamentoConcentracion || ""}*`,
    `Cantidad: *${d.cantidadEntregada}* | Lote: ${d.lote}`,
    `Indicaciones: ${d.posologia || "Según récipe"}`,
    `Entregado por: ${d.operadorNombre}`,
    `_${brandConfig.footer}_`
  ].join("\n");

  const phone = (d.beneficiarioTelefono || "").replace(/\D/g, "");
  const waUrl = phone
    ? `https://wa.me/${phone.startsWith("58") ? phone : "58" + phone.replace(/^0/, "")}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(waUrl, "_blank");
});

// ============================================================================
// 13. EXPORTACIÓN EJECUTIVA EXCEL (.XLSX) Y ACTA OFICIAL PDF
// ============================================================================
bindEvent("btn-export-excel", "click", () => {
  if (typeof XLSX === "undefined") return showToast("Librería Excel no disponible.", "error");

  const wb = XLSX.utils.book_new();

  const rowsEntregas = getFilteredEntregas().map((e) => ({
    "Código Acta": e.codigoActa || e.id,
    "Fecha y Hora": formatTimestamp(e.fecha),
    "Jornada": e.jornada || "",
    "Beneficiario": e.beneficiarioNombre || "",
    "Cédula": e.beneficiarioCedula || "",
    "Edad": e.beneficiarioEdad ?? "",
    "Teléfono": e.beneficiarioTelefono || "",
    "Sector / Comunidad": e.beneficiarioSector || "",
    "Patología": e.beneficiarioPatologia || "",
    "Récipe": e.tieneReceta ? "Sí" : "No",
    "Medicamento": e.medicamentoNombre || "",
    "Concentración": e.medicamentoConcentracion || "",
    "Lote": e.lote || "",
    "Cantidad Entregada": Number(e.cantidadEntregada || 0),
    "Indicaciones": e.posologia || "",
    "Operador": e.operadorNombre || "",
    "Estado": e.estado === "anulada" ? `ANULADA (${e.motivoAnulacion || ""})` : "COMPLETADA"
  }));
  const wsEntregas = XLSX.utils.json_to_sheet(rowsEntregas);
  XLSX.utils.book_append_sheet(wb, wsEntregas, "Entregas_Beneficiarios");

  const rowsInv = medicamentosList.map((m) => ({
    "Medicamento": m.nombre || "",
    "Principio Activo": m.principioActivo || "",
    "Forma": m.forma || "",
    "Concentración": m.concentracion || "",
    "Categoría": m.categoria || "",
    "Lote": m.lote || "",
    "Caducidad": m.caducidad || "",
    "Stock Inicial": Number(m.stockInicial || 0),
    "Stock Disponible": Number(m.stockActual || 0),
    "Donante": m.donante || ""
  }));
  const wsInv = XLSX.utils.json_to_sheet(rowsInv);
  XLSX.utils.book_append_sheet(wb, wsInv, "Inventario_Actual");

  const valid = getFilteredEntregas().filter((e) => e.estado !== "anulada");
  const summaryMap = {};
  valid.forEach((e) => {
    const key = `${e.medicamentoNombre} ${e.medicamentoConcentracion || ""}`.trim();
    summaryMap[key] = (summaryMap[key] || 0) + Number(e.cantidadEntregada || 0);
  });
  const rowsSummary = Object.entries(summaryMap).map(([med, total]) => ({
    "Medicamento": med,
    "Total Unidades Dispensadas": total
  }));
  const wsSummary = XLSX.utils.json_to_sheet(rowsSummary);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Resumen_Dispensacion");

  const fileName = `${brandConfig.orgName.replace(/\s+/g, "_")}_Reporte_${new Date().toISOString().slice(0, 10)}.xlsx`;
  XLSX.writeFile(wb, fileName);
  showToast("Reporte Excel descargado correctamente.", "success");
});

bindEvent("btn-export-pdf-acta", "click", () => {
  if (!window.jspdf) return showToast("Librería PDF no disponible.", "error");
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "letter" });

  const jornadaSel = document.getElementById("hist-filter-jornada")?.value || brandConfig.jornadaActiva;
  const filtered = getFilteredEntregas().filter((e) => e.estado !== "anulada");

  if (brandConfig.logoBase64) {
    try {
      pdf.addImage(brandConfig.logoBase64, "PNG", 14, 10, 18, 18);
    } catch (_) {}
  }

  pdf.setFontSize(16);
  pdf.setTextColor(15, 118, 110);
  pdf.text(brandConfig.orgName.toUpperCase(), 36, 17);

  pdf.setFontSize(10);
  pdf.setTextColor(71, 85, 105);
  pdf.text(`Acta Oficial de Entrega de Medicamentos — ${jornadaSel}`, 36, 23);
  pdf.text(`Generado el: ${new Date().toLocaleString("es-VE")} | Total Beneficiarios Atendidos: ${filtered.length}`, 36, 28);

  const tableRows = filtered.map((e, idx) => [
    idx + 1,
    e.codigoActa || "",
    e.beneficiarioNombre || "",
    e.beneficiarioCedula || "",
    e.beneficiarioSector || "",
    `${e.medicamentoNombre} ${e.medicamentoConcentracion || ""}`,
    e.lote || "",
    e.cantidadEntregada,
    e.operadorNombre || "",
    ""
  ]);

  pdf.autoTable({
    startY: 34,
    head: [["#", "Acta", "Beneficiario", "Cédula", "Sector", "Medicamento", "Lote", "Cant.", "Operador", "Firma / Huella"]],
    body: tableRows,
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [15, 118, 110], textColor: 255 },
    columnStyles: { 9: { cellWidth: 28 } }
  });

  const finalY = (pdf.lastAutoTable?.finalY || 160) + 18;
  if (finalY < 195) {
    pdf.setDrawColor(100, 116, 139);
    pdf.line(25, finalY, 95, finalY);
    pdf.text("Coordinador de Jornada", 38, finalY + 5);

    pdf.line(175, finalY, 245, finalY);
    pdf.text("Responsable de Farmacia / Inventario", 180, finalY + 5);
  }

  pdf.save(`Acta_${brandConfig.orgName.replace(/\s+/g, "_")}_${new Date().toISOString().slice(0, 10)}.pdf`);
  showToast("Acta PDF generada con espacios de firma.", "success");
});

// ============================================================================
// 14. MÓDULO 4: CONFIGURACIÓN (JORNADAS, CUOTAS Y USUARIOS)
// ============================================================================
bindEvent("form-new-jornada", "submit", async (e) => {
  e.preventDefault();
  if (!isEffectiveAdmin()) return showToast("Requiere sesión principal de Administrador.", "error");

  const nombre = document.getElementById("jor-nombre").value.trim();
  const fecha = document.getElementById("jor-fecha").value;
  const lugar = document.getElementById("jor-lugar").value.trim();

  try {
    await addDoc(collection(db, "jornadas"), {
      nombre,
      fecha,
      lugar,
      createdAt: serverTimestamp()
    });
    brandConfig.jornadaActiva = nombre;
    await setDoc(doc(db, "configuracion", "marca"), { jornadaActiva: nombre }, { merge: true });
    localStorage.setItem("raziel_brand_config", JSON.stringify(brandConfig));
    syncBrandUI();
    e.target.reset();
    document.getElementById("jor-fecha").value = new Date().toISOString().split("T")[0];
    showToast(`Jornada "${nombre}" creada y activada.`, "success");
  } catch (err) {
    showToast("Error al crear jornada.", "error");
  }
});

function renderJornadasList() {
  const container = document.getElementById("jornadas-list");
  if (!container) return;
  if (jornadasList.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-400">No hay jornadas registradas aún.</p>`;
    return;
  }
  container.innerHTML = jornadasList
    .map((j) => {
      const isActiva = brandConfig.jornadaActiva === j.nombre;
      return `
        <div class="flex items-center justify-between p-2.5 rounded-xl border ${isActiva ? "bg-teal-50 border-teal-300" : "bg-slate-50 border-slate-200"}">
          <div>
            <div class="text-xs font-bold text-slate-800">${esc(j.nombre)}</div>
            <div class="text-[11px] text-slate-500">${esc(j.fecha)} • ${esc(j.lugar)}</div>
          </div>
          ${
            isActiva
              ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-700 text-white">ACTIVA</span>`
              : `<button onclick="activateJornada('${esc(j.nombre)}')" class="text-xs text-teal-700 hover:underline font-semibold">Activar</button>`
          }
        </div>
      `;
    })
    .join("");
}

window.activateJornada = async (nombre) => {
  if (!isEffectiveAdmin()) return;
  brandConfig.jornadaActiva = nombre;
  localStorage.setItem("raziel_brand_config", JSON.stringify(brandConfig));
  syncBrandUI();
  renderJornadasList();
  renderCuotasList();
  await setDoc(doc(db, "configuracion", "marca"), { jornadaActiva: nombre }, { merge: true });
  showToast(`Jornada activa cambiada a: ${nombre}`, "success");
};

bindEvent("form-new-cuota", "submit", async (e) => {
  e.preventDefault();
  if (!isEffectiveAdmin()) return showToast("Requiere sesión principal de Administrador.", "error");

  const mesa = document.getElementById("cuota-mesa").value.trim();
  const medId = document.getElementById("cuota-med-select").value;
  const cantidad = parseInt(document.getElementById("cuota-cantidad").value, 10);
  const med = medicamentosList.find((m) => m.id === medId);
  if (!med) return;

  try {
    await addDoc(collection(db, "cuotas"), {
      mesa,
      medicamentoId: med.id,
      medicamentoNombre: `${med.nombre} ${med.concentracion || ""}`,
      cantidad,
      jornada: brandConfig.jornadaActiva,
      createdAt: serverTimestamp()
    });
    e.target.reset();
    showToast("Cuota asignada.", "success");
  } catch (err) {
    showToast("Error al asignar cuota.", "error");
  }
});

function renderCuotasList() {
  const container = document.getElementById("cuotas-list");
  if (!container) return;
  if (cuotasList.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-400">Sin cuotas asignadas.</p>`;
    return;
  }

  const activeJornada = brandConfig.jornadaActiva;
  container.innerHTML = cuotasList
    .map((c) => {
      const entregadas = entregasList
        .filter(
          (e) =>
            e.estado !== "anulada" &&
            e.medicamentoId === c.medicamentoId &&
            e.jornada === activeJornada
        )
        .reduce((sum, e) => sum + Number(e.cantidadEntregada || 0), 0);

      const restantes = Math.max(0, Number(c.cantidad || 0) - entregadas);

      return `
        <div class="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
          <div>
            <span class="font-bold text-slate-800">${esc(c.mesa)}:</span>
            <span>${esc(c.cantidad)} unid. de ${esc(c.medicamentoNombre)}</span>
            <div class="text-[11px] text-teal-700 font-medium">Dispensado en jornada: ${entregadas} | Restan: ${restantes}</div>
          </div>
          <button onclick="deleteCuota('${esc(c.id)}')" class="text-rose-600 hover:underline font-medium">Quitar</button>
        </div>
      `;
    })
    .join("");
}

window.deleteCuota = async (id) => {
  if (!isEffectiveAdmin()) return;
  await deleteDoc(doc(db, "cuotas", id));
};

bindEvent("form-new-user", "submit", async (e) => {
  e.preventDefault();
  if (!isEffectiveAdmin()) return showToast("Requiere sesión principal de Administrador.", "error");

  const nombre = document.getElementById("usr-nombre").value.trim();
  const email = document.getElementById("usr-email").value.trim();
  const pass = document.getElementById("usr-password").value;
  const role = document.getElementById("usr-role").value;
  const pinOffline = document.getElementById("usr-pin").value.trim();

  if (!/^\d{4}$/.test(pinOffline)) {
    return showToast("El PIN debe tener exactamente 4 dígitos numéricos.", "warning");
  }

  try {
    const secondaryApp = initializeApp(firebaseConfig, "SecondaryUserCreator_" + Date.now());
    const secondaryAuth = getAuth(secondaryApp);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, pass);

    await setDoc(doc(db, "usuarios", cred.user.uid), {
      uid: cred.user.uid,
      nombre,
      email,
      role,
      pinOffline,
      createdAt: serverTimestamp()
    });

    await signOut(secondaryAuth);
    e.target.reset();
    showToast(`Usuario ${nombre} registrado exitosamente.`, "success");
  } catch (err) {
    console.error(err);
    showToast("Error creando usuario. Verifica que el correo no esté registrado.", "error");
  }
});

function renderUsersList() {
  const container = document.getElementById("users-list");
  if (!container) return;
  container.innerHTML = allUsersList
    .map(
      (u) => `
      <div class="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
        <div>
          <div class="font-bold text-slate-800">${esc(u.nombre)} <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">${esc(u.role)}</span></div>
          <div class="text-slate-500">${esc(u.email)} • PIN Relevo: <span class="font-mono font-bold">${esc(u.pinOffline)}</span></div>
        </div>
      </div>
    `
    )
    .join("");
}

// ============================================================================
// 15. INICIALIZACIÓN DE PWA Y ARRANQUE
// ============================================================================
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((err) => console.warn("SW no registrado:", err));
  });
}

loadLocalBrandCache();
updateNetworkUI();
const jorFechaEl = document.getElementById("jor-fecha");
if (jorFechaEl) jorFechaEl.value = new Date().toISOString().split("T")[0];
if (window.lucide) lucide.createIcons();
window.__razielReady = true;