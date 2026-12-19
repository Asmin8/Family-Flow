/* ==========================================================================
   FAMILYFLOW — MAIN JAVASCRIPT CODEBASE
   Comprehensive Family Chore, Routine, Reward & Multi-Child System
   ========================================================================== */

// ==========================================================================
// 1. DATA MODELS & CLEAN STARTER TEMPLATES (NO DEMO DATA)
// ==========================================================================

const STARTER_DEFAULT_REWARDS = [
  { id: "rew_def_1", name: "30 min Phone Time", description: "30 minutes of games or videos on mobile.", cost: 30, icon: "📱", category: "Entertainment", isDefault: true, active: true },
  { id: "rew_def_2", name: "1 Hour Gaming", description: "1 full hour on console or PC gaming.", cost: 50, icon: "🎮", category: "Entertainment", isDefault: true, active: true },
  { id: "rew_def_3", name: "Watch a Movie", description: "Pick a movie for family weekend movie night.", cost: 60, icon: "🎬", category: "Entertainment", isDefault: true, active: true },
  { id: "rew_def_4", name: "Choose Dessert/Snack", description: "Select your favorite evening treat.", cost: 35, icon: "🍫", category: "Food", isDefault: true, active: true },
  { id: "rew_def_5", name: "Stay Up 30m Later", description: "Extend bedtime or free time by 30 mins.", cost: 40, icon: "🌙", category: "Privileges", isDefault: true, active: true },
  { id: "rew_def_6", name: "Choose Dinner", description: "Pick what the family makes or orders for dinner.", cost: 100, icon: "🍕", category: "Food", isDefault: true, active: true, dailyLimit: 1 }
];

function generateFamilyCode() {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `FAM-${num}`;
}

function createEmptyFamilyState(options = {}) {
  const includeStarterRewards = options.includeStarterRewards !== false;
  return {
    family: {
      id: "fam_" + Date.now().toString(36),
      name: options.familyName || "Our Family",
      familyCode: options.familyCode || generateFamilyCode(),
      deviceMode: options.deviceMode || "same_device",
      createdAt: new Date().toISOString()
    },
    selectedChildId: null,
    children: [],
    responsibilities: [],
    routineItems: [],
    rewards: includeStarterRewards ? JSON.parse(JSON.stringify(STARTER_DEFAULT_REWARDS)) : [],
    transactions: [],
    rewardRequests: [],
    competition: {
      enabled: false, // Always OFF by default for real new families
      bonus: 10,
      periodName: "Weekly Family Challenge",
      history: []
    },
    familyChallenge: {
      enabled: false,
      title: "Complete 25 responsibilities this week",
      targetCount: 25,
      timePeriod: "This Week",
      rewardDesc: "Family movie night 🎬"
    },
    specialEvent: {
      active: false,
      type: "none",
      name: "",
      note: ""
    },
    familySettings: {
      competitionMode: false,
      competitionBonus: 10,
      familyChallengesEnabled: false,
      achievementsEnabled: options.enableStreaks !== false,
      streaksEnabled: options.enableStreaks !== false,
      requireRewardApproval: true
    }
  };
}

// ==========================================================================
// 2. STATE MANAGEMENT, LOCAL STORAGE & FIREBASE CLOUD SYNC
// ==========================================================================

const STORAGE_KEY = "familyflow_app_state_v2";

let appState = {
  currentRole: "parent", // 'parent' or 'child'
  selectedChildId: null,
  remoteLockedChildId: null, // Set when a child logs in from their own remote device
  needsOnboarding: false,
  data: createEmptyFamilyState(),
  rewardFilterCategory: "all"
};

let firebaseDb = null;
let firebaseReady = false;
let cloudUnsubscribe = null;
let isApplyingRemoteSnapshot = false;

function isFirebaseConfigured() {
  const cfg = typeof window !== "undefined" ? window.FAMILYFLOW_FIREBASE_CONFIG : null;
  return !!(cfg && cfg.apiKey && cfg.apiKey !== "YOUR_API_KEY" && cfg.projectId && cfg.projectId !== "YOUR_PROJECT_ID");
}

function updateSyncStatusUI(statusText, isCloud) {
  const pill = document.getElementById("syncStatusPill");
  if (pill) {
    pill.textContent = statusText;
    pill.classList.toggle("local", !isCloud);
  }
  const info = document.getElementById("settingsSyncInfo");
  if (info) {
    info.textContent = isCloud
      ? `Status: Connected to Firebase Firestore (${appState.data.family.familyCode})`
      : "Status: Local Storage mode (configure firebase-config.js per guide.md for multi-device cloud sync)";
  }
}

function initFirebase() {
  if (typeof firebase === "undefined" || !isFirebaseConfigured()) {
    firebaseReady = false;
    updateSyncStatusUI("💾 Local Storage", false);
    return;
  }

  try {
    if (!firebase.apps.length) {
      firebase.initializeApp(window.FAMILYFLOW_FIREBASE_CONFIG);
    }
    firebaseDb = firebase.firestore();
    firebaseReady = true;

    // Sign in anonymously so Firestore security rules can require request.auth != null
    if (firebase.auth) {
      firebase.auth().signInAnonymously().catch(err => {
        console.warn("Firebase anonymous auth warning:", err.message);
      });
    }

    updateSyncStatusUI("☁️ Cloud Synced", true);

    if (!appState.needsOnboarding && appState.data.family && appState.data.family.familyCode) {
      subscribeToFamilyCloud(appState.data.family.familyCode);
    }
  } catch (err) {
    console.error("Firebase initialization failed:", err);
    firebaseReady = false;
    updateSyncStatusUI("💾 Local Storage", false);
  }
}

function subscribeToFamilyCloud(familyCode) {
  if (!firebaseReady || !firebaseDb || !familyCode) return;
  if (cloudUnsubscribe) {
    cloudUnsubscribe();
    cloudUnsubscribe = null;
  }

  const code = familyCode.trim().toUpperCase();
  cloudUnsubscribe = firebaseDb.collection("families").doc(code).onSnapshot(doc => {
    if (!doc.exists) return;
    const remoteData = doc.data();
    if (!remoteData || !remoteData.children) return;

    isApplyingRemoteSnapshot = true;
    appState.data = remoteData;
    if (appState.remoteLockedChildId) {
      appState.selectedChildId = appState.remoteLockedChildId;
      appState.currentRole = "child";
    }
    ensureStateIntegrity();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        currentRole: appState.currentRole,
        selectedChildId: appState.selectedChildId,
        remoteLockedChildId: appState.remoteLockedChildId,
        data: appState.data
      }));
    } catch (e) {}
    renderAll();
    isApplyingRemoteSnapshot = false;
  }, err => {
    console.warn("Firestore snapshot listener error:", err.message);
  });
}

const PENDING_SYNC_KEY = "familyflow_pending_cloud_sync";

function isAppOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function notifyIfOfflineForParentComm(actionMessage) {
  if (!isAppOffline()) return;
  try {
    localStorage.setItem(PENDING_SYNC_KEY, "true");
  } catch (e) {}
  updateSyncStatusUI("📡 Offline (Saved)", false);

  const textEl = document.getElementById("offlineNoticeText");
  if (textEl) {
    textEl.textContent = actionMessage || "You are offline. The communication happens automatically after the internet arrives.";
  }
  openModal("modalOfflineNotice");
}

function syncFamilyToCloud() {
  if (isAppOffline()) {
    try {
      localStorage.setItem(PENDING_SYNC_KEY, "true");
    } catch (e) {}
    updateSyncStatusUI("📡 Offline (Saved)", false);
    return;
  }

  if (!firebaseReady || !firebaseDb || isApplyingRemoteSnapshot || appState.needsOnboarding) return;
  const code = appState.data.family && appState.data.family.familyCode;
  if (!code) return;

  firebaseDb.collection("families").doc(code.trim().toUpperCase()).set(appState.data, { merge: true })
    .then(() => {
      try {
        localStorage.removeItem(PENDING_SYNC_KEY);
      } catch (e) {}
      updateSyncStatusUI("☁️ Cloud Synced", true);
    })
    .catch(err => console.warn("Cloud sync write warning:", err.message));
}

async function fetchFamilyFromCloud(familyCode) {
  if (!firebaseReady || !firebaseDb) {
    throw new Error("Firebase is not configured yet. Please add your keys in firebase-config.js (see guide.md).");
  }
  const code = familyCode.trim().toUpperCase();
  const doc = await firebaseDb.collection("families").doc(code).get();
  if (!doc.exists) {
    throw new Error(`No family found with code "${code}". Please check the code with your parent.`);
  }
  return doc.data();
}

// ==========================================================================
// 2B. IMAGE UPLOAD (/api/upload) & FIRESTORE URL SAVING
// ==========================================================================

let activeProofRespId = null;

/**
 * Uploads an image File to /api/upload using FormData field name "image".
 * Returns the parsed JSON response containing { url, filename, ... }.
 */
async function uploadImageToServer(file) {
  if (!file) {
    throw new Error("Please select an image file first.");
  }
  if (!file.type || !file.type.startsWith("image/")) {
    throw new Error("Only image files are supported.");
  }
  if (isAppOffline()) {
    throw new Error("You are offline. Connect to the internet to upload a photo.");
  }

  const formData = new FormData();
  formData.append("image", file);

  const res = await fetch("/api/upload", {
    method: "POST",
    body: formData
  });

  const rawText = await res.text();
  let data = {};
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch (e) {
    data = { error: rawText || "Invalid server response" };
  }

  if (!res.ok) {
    throw new Error(data.error || `Upload failed (${res.status})`);
  }
  if (!data.url) {
    throw new Error("Upload succeeded but server did not return an image URL.");
  }

  return data;
}

/**
 * Standalone helper adapted for FamilyFlow's Firebase Compat Firestore.
 * Uploads an image via /api/upload and saves its URL in Firestore.
 */
async function uploadImageAndSavePost({ file, title, collectionName = "posts" }) {
  if (!firebaseReady || !firebaseDb) {
    throw new Error("Firebase is not connected. Configure firebase-config.js first.");
  }

  const data = await uploadImageToServer(file);
  const child = getCurrentChild();

  await firebaseDb.collection(collectionName).add({
    title: title || "Untitled",
    imageUrl: data.url,
    filename: data.filename || null,
    familyCode: appState.data.family && appState.data.family.familyCode ? appState.data.family.familyCode : null,
    childId: child ? child.id : null,
    createdAt: Date.now()
  });

  return data.url;
}

function triggerProofPhotoUpload(respId) {
  const input = document.getElementById("proofPhotoInput");
  if (!input) return;
  activeProofRespId = respId;
  input.value = "";
  input.click();
}

async function uploadTaskProof(respId, file) {
  const resp = appState.data.responsibilities.find(r => r.id === respId);
  if (!resp || !file) return;

  showToast("Uploading photo proof...");
  try {
    const data = await uploadImageToServer(file);
    resp.proofImageUrl = data.url;
    resp.proofFilename = data.filename || null;
    resp.proofUploadedAt = Date.now();
    saveAppState();
    renderAll();
    showToast("Photo proof attached and saved! 📷");
  } catch (err) {
    console.error("Photo upload failed:", err);
    showToast(`Upload failed: ${err.message}`);
  }
}

function removeTaskProof(respId) {
  const resp = appState.data.responsibilities.find(r => r.id === respId);
  if (!resp) return;
  delete resp.proofImageUrl;
  delete resp.proofFilename;
  delete resp.proofUploadedAt;
  saveAppState();
  renderAll();
  showToast("Photo proof removed.");
}

// Helper: Retrieve the currently active child object
function getCurrentChild() {
  if (!appState.data.children || appState.data.children.length === 0) {
    return null;
  }
  const child = appState.data.children.find(c => c.id === appState.selectedChildId);
  return child || appState.data.children[0];
}

// Load state from localStorage
function loadAppState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      appState.data = parsed.data || createEmptyFamilyState();
      appState.currentRole = parsed.currentRole || "parent";
      appState.remoteLockedChildId = parsed.remoteLockedChildId || null;
      appState.selectedChildId = parsed.selectedChildId || (appState.data.children && appState.data.children[0] ? appState.data.children[0].id : null);
      appState.needsOnboarding = !appState.data.children || appState.data.children.length === 0;
    } else {
      appState.data = createEmptyFamilyState();
      appState.needsOnboarding = true;
    }
  } catch (err) {
    console.error("Failed to load local storage state:", err);
    appState.data = createEmptyFamilyState();
    appState.needsOnboarding = true;
  }

  ensureStateIntegrity();
}

function ensureStateIntegrity() {
  const emptyTemplate = createEmptyFamilyState();
  if (!appState.data.family) appState.data.family = emptyTemplate.family;
  if (!appState.data.family.familyCode) appState.data.family.familyCode = generateFamilyCode();
  if (!appState.data.family.deviceMode) appState.data.family.deviceMode = "same_device";
  if (!Array.isArray(appState.data.children)) appState.data.children = [];
  if (!Array.isArray(appState.data.responsibilities)) appState.data.responsibilities = [];
  if (!Array.isArray(appState.data.routineItems)) appState.data.routineItems = [];
  if (!Array.isArray(appState.data.rewards)) appState.data.rewards = [];
  if (!Array.isArray(appState.data.transactions)) appState.data.transactions = [];
  if (!Array.isArray(appState.data.rewardRequests)) appState.data.rewardRequests = [];

  if (appState.data.children.length > 0) {
    if (!appState.selectedChildId || !appState.data.children.some(c => c.id === appState.selectedChildId)) {
      appState.selectedChildId = appState.data.children[0].id;
    }
  } else {
    appState.selectedChildId = null;
  }

  // Repair any responsibility or routine item missing an id
  appState.data.responsibilities.forEach(r => {
    if (!r.id) r.id = generateUniqueId("resp");
  });
  appState.data.routineItems.forEach(item => {
    if (!item.id) item.id = generateUniqueId("rout");
  });

  appState.data.child = getCurrentChild();

  if (!appState.data.familySettings) appState.data.familySettings = emptyTemplate.familySettings;
  if (!appState.data.competition) appState.data.competition = emptyTemplate.competition;
  if (!appState.data.familyChallenge) appState.data.familyChallenge = emptyTemplate.familyChallenge;
  if (!appState.data.specialEvent) appState.data.specialEvent = emptyTemplate.specialEvent;
}

// Save current appState to localStorage and Firebase (if configured)
function saveAppState() {
  try {
    ensureStateIntegrity();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      currentRole: appState.currentRole,
      selectedChildId: appState.selectedChildId,
      remoteLockedChildId: appState.remoteLockedChildId,
      data: appState.data
    }));
    syncFamilyToCloud();
  } catch (err) {
    console.error("Failed to save state:", err);
  }
}

// Clear local data and open the Welcome Setup Wizard
function startFreshSetup() {
  if (cloudUnsubscribe) {
    cloudUnsubscribe();
    cloudUnsubscribe = null;
  }
  localStorage.removeItem(STORAGE_KEY);
  appState.currentRole = "parent";
  appState.remoteLockedChildId = null;
  appState.selectedChildId = null;
  appState.needsOnboarding = true;
  appState.data = createEmptyFamilyState();
  renderAll();
  openOnboardingModal(false);
}

// ==========================================================================
// 3. MULTI-CHILD MANAGEMENT & CHILD SWITCHING
// ==========================================================================

/**
 * Add a new child to the family (Requirement 1 & 25)
 */
function addChild(childData) {
  if (!childData.name || !childData.name.trim()) {
    showToast("Child name is required!");
    return null;
  }

  const newChild = {
    id: generateUniqueId("child"),
    name: childData.name.trim(),
    avatar: childData.avatar || "🧒",
    age: childData.age ? Number(childData.age) : null,
    color: childData.color || "#4F46E5",
    balance: 0,
    allowDebt: childData.allowDebt !== false,
    maxDebt: childData.maxDebt !== undefined ? Number(childData.maxDebt) : 50,
    childAccountEnabled: childData.childAccountEnabled !== false,
    pin: childData.pin ? String(childData.pin).trim() : null,
    streak: 0,
    lastStreakDate: null,
    achievements: [],
    createdAt: new Date().toISOString()
  };

  appState.data.children.push(newChild);
  appState.selectedChildId = newChild.id;

  saveAppState();
  renderAll();
  showToast(`Added ${newChild.name} to the family! 🎉`);
  return newChild;
}

/**
 * Remove a child from the family (Requirement 25)
 */
function removeChild(childId) {
  if (appState.data.children.length <= 1) {
    alert("A family must have at least one child profile!");
    return;
  }

  const child = appState.data.children.find(c => c.id === childId);
  if (!child) return;

  if (!confirm(`Are you sure you want to remove ${child.name}? This will delete their tasks and balance records.`)) {
    return;
  }

  appState.data.children = appState.data.children.filter(c => c.id !== childId);
  appState.data.responsibilities = appState.data.responsibilities.filter(r => r.childId !== childId);
  appState.data.routineItems = appState.data.routineItems.filter(i => i.childId !== childId);
  appState.data.transactions = appState.data.transactions.filter(t => t.childId !== childId);
  appState.data.rewardRequests = appState.data.rewardRequests.filter(req => req.childId !== childId);

  if (appState.selectedChildId === childId) {
    appState.selectedChildId = appState.data.children[0].id;
  }

  saveAppState();
  renderAll();
  showToast(`Removed ${child.name}.`);
}

/**
 * Switch active child (Requirement 3 & 25)
 * CRITICAL: In Child Mode, child switching is strictly prevented!
 */
function switchChild(childId) {
  if (appState.currentRole === "child") {
    // Requirement 3: A child must NEVER be able to switch to another child's account from Child Mode.
    showToast("⚠️ Child mode cannot switch to another child account.");
    return;
  }

  const child = appState.data.children.find(c => c.id === childId);
  if (!child) return;

  appState.selectedChildId = childId;
  appState.data.child = child;

  saveAppState();
  renderAll();
}

// ==========================================================================
// 4. ECONOMY SAFEGUARDS & UTILITIES
// ==========================================================================

function getAverageDailyEarningRate() {
  const currentChild = getCurrentChild();
  if (!currentChild) return 35;

  const tasks = appState.data.responsibilities.filter(r => r.childId === currentChild.id);
  let totalDailyPoints = 0;

  tasks.forEach(task => {
    if (task.frequency === "Daily" || task.frequency === "Weekdays") {
      totalDailyPoints += Number(task.points) || 0;
    }
  });

  return Math.max(totalDailyPoints, 35);
}

function getEffortDaysEstimate(cost) {
  const dailyRate = getAverageDailyEarningRate();
  const days = (cost / dailyRate).toFixed(1);
  return days <= 0.3 ? "less than a day" : `approx. ${days} days`;
}

function canAffordReward(cost) {
  const child = getCurrentChild();
  if (!child) return false;
  const maxDebt = child.allowDebt ? Number(child.maxDebt) : 0;
  const minAllowedBalance = -maxDebt;
  return (child.balance - cost) >= minAllowedBalance;
}

function generateUniqueId(prefix) {
  return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
}

function formatDate(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

// ==========================================================================
// 5. TRANSACTIONS & POINT LEDGER
// ==========================================================================

/**
 * Creates an immutable transaction and updates the designated child's balance.
 * Requirement 21: Every point event creates a transaction; never silently modify balance.
 */
function recordTransaction(description, amount, type, relatedEntityId = null, targetChildId = null) {
  const childId = targetChildId || appState.selectedChildId;
  const child = appState.data.children.find(c => c.id === childId) || getCurrentChild();
  if (!child) return null;

  const newBalance = Number(child.balance) + Number(amount);
  child.balance = newBalance;

  const newTx = {
    id: generateUniqueId("tx"),
    childId: child.id,
    childName: child.name,
    date: new Date().toISOString(),
    description: description,
    amount: Number(amount),
    type: type, // 'responsibility_reward' | 'bonus' | 'parent_adjustment' | 'penalty' | 'reward_purchase' | 'reward_refund'
    balanceAfter: newBalance,
    relatedEntityId: relatedEntityId
  };

  appState.data.transactions.unshift(newTx);
  saveAppState();
  return newTx;
}

// ==========================================================================
// 6. RESPONSIBILITIES & APPROVAL LOGIC
// ==========================================================================

function createOrUpdateResponsibility(formData) {
  const responsibilities = appState.data.responsibilities;
  const currentChild = getCurrentChild();

  if (formData.id) {
    const index = responsibilities.findIndex(r => r.id === formData.id);
    if (index !== -1) {
      responsibilities[index] = { ...responsibilities[index], ...formData };
      showToast("Responsibility updated!");
    }
  } else {
    const newResp = {
      ...formData,
      id: generateUniqueId("resp"),
      childId: currentChild.id,
      status: "available",
      completedAt: null,
      createdAt: new Date().toISOString()
    };
    responsibilities.unshift(newResp);
    showToast(`New responsibility created for ${currentChild.name}!`);
  }

  saveAppState();
  renderAll();
}

function markResponsibilityComplete(respId) {
  const resp = appState.data.responsibilities.find(r => r.id === respId);
  if (!resp) return;

  if (resp.parentApprovalRequired) {
    resp.status = "pending";
    resp.completedAt = new Date().toISOString();
    playChime("chime");
    showToast("Task marked complete! Waiting for parent approval ⏳");
  } else {
    // Auto-approve if approval not required
    resp.status = "completed";
    resp.completedAt = new Date().toISOString();
    recordTransaction(resp.title, resp.points, "responsibility_reward", resp.id, resp.childId);
    updateStreak(resp.childId);
    checkAchievements(resp.childId);
    playChime("coin");
    triggerConfetti();
    showToast(`Task completed! +${resp.points} ⭐ earned 🎉`);
  }

  saveAppState();
  renderAll();
  if (resp.parentApprovalRequired) {
    notifyIfOfflineForParentComm("You are offline. Your completed task is saved, and communication with your parents will happen automatically after the internet arrives.");
  }
}

function approveResponsibility(respId) {
  const resp = appState.data.responsibilities.find(r => r.id === respId);
  if (!resp || resp.status !== "pending") return;

  resp.status = "completed";
  recordTransaction(resp.title, resp.points, "responsibility_reward", resp.id, resp.childId);
  
  // Update completion streak & check achievements
  updateStreak(resp.childId);
  checkAchievements(resp.childId);

  const child = appState.data.children.find(c => c.id === resp.childId);
  playChime("coin");
  triggerConfetti();
  showToast(`Approved "${resp.title}" for ${child ? child.name : 'child'}! Awarded +${resp.points} ⭐`);
  
  saveAppState();
  renderAll();
}

function rejectResponsibility(respId) {
  const resp = appState.data.responsibilities.find(r => r.id === respId);
  if (!resp) return;

  resp.status = "available";
  resp.completedAt = null;
  showToast(`Task "${resp.title}" was returned to available status.`);

  saveAppState();
  renderAll();
}

function deleteResponsibility(respId) {
  if (!confirm("Are you sure you want to delete this responsibility?")) return;
  appState.data.responsibilities = appState.data.responsibilities.filter(r => r.id !== respId);
  saveAppState();
  renderAll();
  showToast("Responsibility deleted.");
}

// ==========================================================================
// 7. CUSTOM REWARDS SHOP & AVAILABILITY
// ==========================================================================

/**
 * Add custom reward (Requirements 4, 5, 6, 25)
 */
function addReward(formData) {
  const newReward = {
    id: generateUniqueId("rew"),
    name: formData.name.trim(),
    icon: formData.icon || "🎁",
    description: formData.description || "",
    cost: Number(formData.cost),
    category: formData.category || "Entertainment",
    isDefault: false,
    active: formData.active !== false,
    dailyLimit: formData.dailyLimit ? Number(formData.dailyLimit) : null,
    weeklyLimit: formData.weeklyLimit ? Number(formData.weeklyLimit) : null,
    createdAt: new Date().toISOString()
  };

  appState.data.rewards.unshift(newReward);
  saveAppState();
  renderAll();
  showToast(`Added custom reward "${newReward.name}"!`);
  return newReward;
}

/**
 * Edit reward (Requirement 25)
 */
function editReward(rewardId, formData) {
  const idx = appState.data.rewards.findIndex(r => r.id === rewardId);
  if (idx === -1) return;

  appState.data.rewards[idx] = {
    ...appState.data.rewards[idx],
    name: formData.name.trim(),
    icon: formData.icon || "🎁",
    description: formData.description || "",
    cost: Number(formData.cost),
    category: formData.category || "Entertainment",
    active: formData.active !== false,
    dailyLimit: formData.dailyLimit ? Number(formData.dailyLimit) : null,
    weeklyLimit: formData.weeklyLimit ? Number(formData.weeklyLimit) : null
  };

  saveAppState();
  renderAll();
  showToast("Reward updated!");
}

/**
 * Delete reward (Requirement 25)
 */
function deleteReward(rewardId) {
  if (!confirm("Are you sure you want to delete this reward?")) return;
  appState.data.rewards = appState.data.rewards.filter(r => r.id !== rewardId);
  saveAppState();
  renderAll();
  showToast("Reward deleted.");
}

/**
 * Toggle reward active/disabled status (Requirement 6)
 */
function toggleRewardActive(rewardId) {
  const reward = appState.data.rewards.find(r => r.id === rewardId);
  if (!reward) return;

  reward.active = !reward.active;
  saveAppState();
  renderAll();
  showToast(`Reward "${reward.name}" is now ${reward.active ? '🟢 Available' : '🔴 Disabled'}.`);
}

/**
 * Child requests a reward (Requirement 25)
 * Points are deducted ONLY upon parent approval!
 */
function requestReward(rewardId) {
  const reward = appState.data.rewards.find(r => r.id === rewardId);
  if (!reward) return;

  // Requirement 6: Disabled rewards cannot be requested
  if (reward.active === false) {
    alert(`"${reward.name}" is currently disabled by parents (e.g. bad weather or paused).`);
    return;
  }

  const child = getCurrentChild();
  if (!canAffordReward(reward.cost)) {
    const debtLimitMsg = child.allowDebt 
      ? `Debt limit is ${child.maxDebt} ⭐. Current balance: ${child.balance} ⭐`
      : `Current balance is ${child.balance} ⭐ and point debt is disabled.`;
    alert(`Cannot request "${reward.name}". Insufficient points!\n${debtLimitMsg}`);
    return;
  }

  // Requirement 19: Check if parent configured instant or approval required
  const requireApproval = appState.data.familySettings ? appState.data.familySettings.requireRewardApproval !== false : true;

  if (!requireApproval) {
    // Instant redemption
    recordTransaction(`Redeemed: ${reward.name}`, -Math.abs(reward.cost), "reward_purchase", reward.id, child.id);
    showToast(`Redeemed "${reward.name}"! -${reward.cost} ⭐`);
    saveAppState();
    renderAll();
    return;
  }

  const newRequest = {
    id: generateUniqueId("req"),
    childId: child.id,
    childName: child.name,
    rewardId: reward.id,
    rewardName: reward.name,
    cost: reward.cost,
    status: "pending",
    requestedAt: new Date().toISOString(),
    processedAt: null
  };

  appState.data.rewardRequests.unshift(newRequest);
  saveAppState();
  renderAll();
  showToast(`Requested "${reward.name}"! Waiting for parent approval 🎁`);
  notifyIfOfflineForParentComm("You are offline. Your reward request is saved, and communication with your parents will happen automatically after the internet arrives.");
}

/**
 * Parent approves reward redemption -> Deducts points now! (Requirement 25: approveReward)
 */
function approveReward(requestId) {
  const request = appState.data.rewardRequests.find(r => r.id === requestId);
  if (!request || request.status !== "pending") return;

  request.status = "approved";
  request.processedAt = new Date().toISOString();

  // Deduct points at approval time
  recordTransaction(`Redeemed: ${request.rewardName}`, -Math.abs(request.cost), "reward_purchase", request.id, request.childId);

  playChime("coin");
  showToast(`Approved reward "${request.rewardName}" for ${request.childName || 'child'}! -${request.cost} ⭐ deducted.`);
  saveAppState();
  renderAll();
}
// Alias for backwards compatibility
const approveRewardRequest = approveReward;

/**
 * Parent rejects reward request -> 0 points deducted! (Requirement 25: rejectReward)
 */
function rejectReward(requestId) {
  const request = appState.data.rewardRequests.find(r => r.id === requestId);
  if (!request) return;

  request.status = "rejected";
  request.processedAt = new Date().toISOString();

  showToast(`Rejected request for "${request.rewardName}". No points deducted.`);
  saveAppState();
  renderAll();
}
// Alias for backwards compatibility
const rejectRewardRequest = rejectReward;

function refundReward(requestId) {
  const request = appState.data.rewardRequests.find(r => r.id === requestId);
  if (!request || request.status !== "approved") return;

  request.status = "refunded";
  recordTransaction(`Refund: ${request.rewardName}`, Math.abs(request.cost), "reward_refund", request.id, request.childId);

  showToast(`Refunded "${request.rewardName}"! +${request.cost} ⭐ restored.`);
  saveAppState();
  renderAll();
}

// ==========================================================================
// 8. SIBLING COMPETITION MODE (Requirements 7 - 12, 25)
// ==========================================================================

function startCompetition() {
  if (appState.data.children.length < 2) {
    alert("Sibling Competition requires at least 2 children in the family!");
    return;
  }
  appState.data.familySettings.competitionMode = true;
  appState.data.competition.enabled = true;
  saveAppState();
  renderAll();
  showToast("🏆 Sibling Competition Mode is now active!");
}

/**
 * Calculate competition score for a child (Requirement 8, 9, 25)
 * CRITICAL FAIRNESS RULE:
 * Only approved responsibilities ('responsibility_reward') completed in the competition period count!
 * No manual bonuses, transfers, refunds, or debt repayments count.
 */
function calculateCompetitionScore(childId, startDate = null, endDate = null) {
  const txs = appState.data.transactions || [];
  const now = Date.now();
  const oneWeekMs = 7 * 24 * 60 * 60 * 1000;
  
  const compStart = startDate ? new Date(startDate).getTime() : (now - oneWeekMs);
  const compEnd = endDate ? new Date(endDate).getTime() : now;

  let totalScore = 0;
  txs.forEach(t => {
    if (t.childId === childId && t.type === "responsibility_reward") {
      const txTime = new Date(t.date).getTime();
      if (txTime >= compStart && txTime <= compEnd) {
        totalScore += Number(t.amount) || 0;
      }
    }
  });

  return totalScore;
}

/**
 * End current competition week & award configured bonus (Requirement 11, 12, 25)
 * TIES RULE: If two or more children finish with the same top score, BOTH receive the bonus!
 */
function endCompetition() {
  if (!appState.data.children || appState.data.children.length < 2) return;

  const children = appState.data.children;
  const scores = children.map(c => ({
    childId: c.id,
    name: c.name,
    avatar: c.avatar,
    points: calculateCompetitionScore(c.id)
  }));

  scores.sort((a, b) => b.points - a.points);
  const maxScore = scores[0].points;

  if (maxScore === 0) {
    alert("No approved responsibility points were earned this week yet!");
    return;
  }

  // Identify all tied top scorers (Requirement 11)
  const winners = scores.filter(s => s.points === maxScore);
  const bonus = Number(appState.data.familySettings.competitionBonus) || 10;

  // Award bonus to each winner
  winners.forEach(w => {
    recordTransaction("🏆 Weekly Competition Winner!", bonus, "bonus", null, w.childId);
  });

  // Save to competition history (Requirement 12)
  const historyEntry = {
    id: generateUniqueId("comp"),
    weekLabel: `Week of ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`,
    winnerNames: winners.map(w => w.name),
    scores: scores,
    bonusAwarded: bonus,
    completedAt: new Date().toISOString()
  };

  appState.data.competition.history.unshift(historyEntry);
  saveAppState();
  renderAll();

  playChime("fanfare");
  triggerConfetti();

  const winnerStr = winners.map(w => w.name).join(" & ");
  alert(`🏆 Competition Week Ended!\n\nWinner(s): ${winnerStr} (${maxScore} pts)\nBonus awarded: +${bonus} ⭐ to each!`);
}

// ==========================================================================
// 9. TEAM CHALLENGE, STREAKS & ACHIEVEMENTS (Requirements 13 - 15, 25)
// ==========================================================================

/**
 * Create or configure Family Team Challenge (Requirement 13 & 25)
 */
function createFamilyChallenge(challengeData) {
  appState.data.familyChallenge = {
    ...appState.data.familyChallenge,
    ...challengeData
  };
  saveAppState();
  renderAll();
  showToast("Family Team Challenge updated!");
}

function getFamilyChallengeProgress() {
  // Count approved responsibilities completed this week across ALL children
  const txs = appState.data.transactions || [];
  const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  
  let count = 0;
  txs.forEach(t => {
    if (t.type === "responsibility_reward") {
      const txTime = new Date(t.date).getTime();
      if (txTime >= oneWeekAgo) {
        count += 1;
      }
    }
  });

  return count;
}

/**
 * Daily responsibility completion streak tracker (Requirement 15 & 25)
 */
function updateStreak(childId) {
  if (appState.data.familySettings && appState.data.familySettings.streaksEnabled === false) return;

  const child = appState.data.children.find(c => c.id === childId);
  if (!child) return;

  const todayStr = new Date().toISOString().split('T')[0];
  if (child.lastStreakDate === todayStr) {
    // Already counted today
    return;
  }

  const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
  if (child.lastStreakDate === yesterday) {
    child.streak = (child.streak || 0) + 1;
  } else {
    child.streak = 1;
  }
  child.lastStreakDate = todayStr;

  // Milestone bonuses (small economy-safe bonus: 7-day = +5 ⭐, 30-day = +10 ⭐)
  if (child.streak === 7) {
    recordTransaction("🔥 7-Day Responsibility Streak Bonus!", 5, "bonus", null, child.id);
    showToast(`🎉 ${child.name} reached a 7-day streak! +5 ⭐ bonus awarded!`);
  } else if (child.streak === 30) {
    recordTransaction("🔥 30-Day Responsibility Streak Bonus!", 10, "bonus", null, child.id);
    showToast(`👑 ${child.name} reached an incredible 30-day streak! +10 ⭐ bonus awarded!`);
  }

  saveAppState();
}

const ACHIEVEMENTS_DEFINITIONS = [
  { id: "first_resp", icon: "🏆", title: "First Responsibility", desc: "Complete your first approved responsibility.", bonus: 5 },
  { id: "streak_7", icon: "🔥", title: "7-Day Streak", desc: "Complete responsibilities for 7 consecutive days.", bonus: 10 },
  { id: "points_100", icon: "⭐", title: "100 Points Club", desc: "Earn 100 total points from completed tasks.", bonus: 10 },
  { id: "helping_hand", icon: "💪", title: "Helping Hand", desc: "Complete 10 helping chores around the house.", bonus: 5 },
  { id: "perfect_day", icon: "🎯", title: "Perfect Day", desc: "Complete all assigned daily responsibilities.", bonus: 5 },
  { id: "points_500", icon: "👑", title: "500 Points Master", desc: "Earn 500 total points for exemplary consistency.", bonus: 15 }
];

/**
 * Unlock achievement for child (Requirement 14 & 25)
 */
function addAchievement(childId, achievementId) {
  if (appState.data.familySettings && appState.data.familySettings.achievementsEnabled === false) return;

  const child = appState.data.children.find(c => c.id === childId);
  if (!child) return;

  if (!child.achievements) child.achievements = [];
  if (child.achievements.some(a => a.id === achievementId)) return; // Already unlocked

  const def = ACHIEVEMENTS_DEFINITIONS.find(d => d.id === achievementId);
  if (!def) return;

  child.achievements.push({
    id: achievementId,
    unlockedAt: new Date().toISOString()
  });

  if (def.bonus > 0) {
    recordTransaction(`🏆 Achievement Unlocked: ${def.title}`, def.bonus, "bonus", null, child.id);
  }

  playChime("fanfare");
  triggerConfetti();
  showToast(`🏆 Badge Unlocked: "${def.title}" for ${child.name}! +${def.bonus} ⭐`);
  saveAppState();
}

function checkAchievements(childId) {
  const child = appState.data.children.find(c => c.id === childId);
  if (!child) return;

  const childTasks = appState.data.responsibilities.filter(r => r.childId === childId && r.status === "completed");
  const childTxs = appState.data.transactions.filter(t => t.childId === childId && t.type === "responsibility_reward");
  const totalPts = childTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const choresCompleted = childTasks.filter(t => t.category === "Chores").length;

  if (childTasks.length >= 1) addAchievement(childId, "first_resp");
  if (child.streak >= 7) addAchievement(childId, "streak_7");
  if (totalPts >= 100) addAchievement(childId, "points_100");
  if (choresCompleted >= 5) addAchievement(childId, "helping_hand");
  if (totalPts >= 500) addAchievement(childId, "points_500");
}

// ==========================================================================
// 10. ROUTINE & ADJUSTMENTS
// ==========================================================================

function createOrUpdateRoutineItem(formData) {
  const items = appState.data.routineItems;
  const currentChild = getCurrentChild();

  if (formData.id) {
    const idx = items.findIndex(i => i.id === formData.id);
    if (idx !== -1) {
      items[idx] = { ...items[idx], ...formData };
      showToast("Routine block updated!");
    }
  } else {
    const newItem = {
      ...formData,
      id: generateUniqueId("rout"),
      childId: currentChild.id,
      tracking: Number(formData.points) > 0
    };
    items.push(newItem);
    showToast("New routine block added!");
  }

  saveAppState();
  renderAll();
}

function deleteRoutineItem(id) {
  if (!confirm("Delete this routine item?")) return;
  appState.data.routineItems = appState.data.routineItems.filter(i => i.id !== id);
  saveAppState();
  renderAll();
  showToast("Routine item deleted.");
}

function applyManualAdjustment(amount, reason, isBonus = true) {
  const type = isBonus ? "bonus" : "penalty";
  const numAmount = isBonus ? Math.abs(Number(amount)) : -Math.abs(Number(amount));
  const desc = isBonus ? `Bonus: ${reason}` : `Deduction: ${reason}`;

  recordTransaction(desc, numAmount, type, null, appState.selectedChildId);
  showToast(isBonus ? `Given +${Math.abs(numAmount)} ⭐ bonus!` : `Deducted -${Math.abs(numAmount)} ⭐.`);
  renderAll();
}

// ==========================================================================
// 11. UI RENDERERS
// ==========================================================================

function switchRole(role) {
  const currentChild = getCurrentChild();

  // Remote child device lock: a child on their own device cannot switch to Parent Mode
  if (appState.remoteLockedChildId) {
    role = "child";
    appState.selectedChildId = appState.remoteLockedChildId;
    const btnParent = document.getElementById("btnRoleParent");
    if (btnParent) btnParent.style.display = "none";
  } else {
    const btnParent = document.getElementById("btnRoleParent");
    if (btnParent) btnParent.style.display = "";
  }

  // Requirement 2: Child account linking simulation
  if (role === "child" && currentChild && currentChild.childAccountEnabled === false) {
    alert(`Child Mode is currently disabled for ${currentChild.name}.\n\nThe parent manages everything for this child. To allow ${currentChild.name} to view Child Mode, enable "Child account enabled" in Family Settings.`);
    return;
  }

  appState.currentRole = role;
  document.body.className = `mode-${role}` + (currentTheme === "dark" ? " theme-dark" : "");
  
  document.getElementById("btnRoleParent").classList.toggle("active", role === "parent");
  document.getElementById("btnRoleChild").classList.toggle("active", role === "child");

  const badge = document.getElementById("currentRoleBadge");
  if (role === "parent") {
    badge.className = "status-badge parent-badge";
    badge.textContent = "Parent Mode Active";
  } else {
    badge.className = "status-badge child-badge";
    badge.textContent = `Child Mode: ${currentChild ? currentChild.name : ''}`;
  }

  // Ensure active tab is allowed in the new role
  const activeTabEl = document.querySelector(".tab-page.active");
  if (activeTabEl) {
    if ((role === "parent" && activeTabEl.classList.contains("child-only")) ||
        (role === "child" && activeTabEl.classList.contains("parent-only"))) {
      switchTab("dashboard");
      return;
    }
  }

  saveAppState();
  renderAll();
}

function switchTab(tabId) {
  document.querySelectorAll(".nav-link").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === tabId);
  });

  document.querySelectorAll(".bottom-nav-item").forEach(item => {
    item.classList.toggle("active", item.dataset.tab === tabId);
  });

  document.querySelectorAll(".tab-page").forEach(page => {
    page.classList.toggle("active", page.id === `tab-${tabId}`);
  });

  // Close mobile menu if open
  document.getElementById("appSidebar").classList.remove("active");
  document.getElementById("sidebarBackdrop").classList.remove("active");

  renderAll();
}

// Main rendering orchestrator
function renderAll() {
  ensureStateIntegrity();
  const child = getCurrentChild();
  if (!child) return;

  // Header Elements
  document.getElementById("headerChildName").textContent = child.name;
  document.getElementById("headerChildAvatar").textContent = child.avatar || "👦";
  document.getElementById("headerChildBalance").textContent = `${child.balance} ⭐`;
  document.getElementById("headerStreakPill").textContent = `🔥 ${child.streak || 0}d`;

  // Update tab headings
  const respChildNameEl = document.getElementById("respChildName");
  if (respChildNameEl) respChildNameEl.textContent = child.name;
  const routineChildNameEl = document.getElementById("routineChildName");
  if (routineChildNameEl) routineChildNameEl.textContent = child.name;

  // Count pending approvals across the family for badge
  const pendingTasks = appState.data.responsibilities.filter(r => r.status === "pending");
  const pendingRewards = appState.data.rewardRequests.filter(r => r.status === "pending");
  const totalPending = pendingTasks.length + pendingRewards.length;

  const navBadge = document.getElementById("navBadgePending");
  if (totalPending > 0) {
    navBadge.textContent = totalPending;
    navBadge.classList.remove("hidden");
  } else {
    navBadge.classList.add("hidden");
  }

  // Render subviews
  renderChildSelector();
  renderSavingsGoal();
  renderSpecialEventBanner();
  renderSiblingCompetitionCard();
  renderFamilyChallengeCard();
  renderDashboard();
  renderResponsibilities();
  renderRoutine();
  renderRewards();
  renderProfileAndStreaks();
  renderHistory();
  renderFocusTab();
  renderStatistics();
  renderSettings();
}

function renderFocusTab() {
  const select = document.getElementById("focusTaskSelect");
  const preview = document.getElementById("focusSelectedTaskPreview");
  const child = getCurrentChild();
  if (!select || !preview || !child) return;

  const prevVal = select.value;
  const availableTasks = (appState.data.responsibilities || []).filter(
    r => r.childId === child.id && r.status === "available"
  );

  select.innerHTML = `<option value="">-- Choose an available task (${availableTasks.length}) --</option>`;
  availableTasks.forEach(t => {
    const opt = document.createElement("option");
    opt.value = t.id;
    opt.textContent = `${t.title} (+${t.points} ⭐)`;
    select.appendChild(opt);
  });

  if (prevVal && availableTasks.some(t => t.id === prevVal)) {
    select.value = prevVal;
  }

  updateFocusTaskPreview();
}

function updateFocusTaskPreview() {
  const select = document.getElementById("focusTaskSelect");
  const preview = document.getElementById("focusSelectedTaskPreview");
  if (!select || !preview) return;

  const task = (appState.data.responsibilities || []).find(r => r.id === select.value);
  if (!task) {
    preview.innerHTML = "Select a task above to see its reward and notes.";
    return;
  }

  preview.innerHTML = `
    <div class="d-flex justify-between align-center mb-1">
      <strong>${escapeHtml(task.title)}</strong>
      <span class="badge badge-warning">+${task.points} ⭐</span>
    </div>
    ${task.description ? `<div class="mb-1">${escapeHtml(task.description)}</div>` : ""}
    ${task.parentNotes ? `<div>📌 <em>${escapeHtml(task.parentNotes)}</em></div>` : ""}`;
}

// --- RENDER CHILD SELECTOR (Requirement 1 & 3) ---
function renderChildSelector() {
  const container = document.getElementById("childPillsList");
  if (!container) return;
  container.innerHTML = "";

  const children = appState.data.children || [];
  children.forEach(c => {
    const btn = document.createElement("button");
    btn.className = `child-select-btn ${c.id === appState.selectedChildId ? 'active' : ''}`;
    btn.innerHTML = `
      <span class="child-btn-avatar">${c.avatar || '👦'}</span>
      <span>${escapeHtml(c.name)}</span>
      <span class="child-btn-badge">${c.balance} ⭐</span>`;
    
    btn.onclick = () => switchChild(c.id);
    container.appendChild(btn);
  });
}

// --- RENDER SPECIAL EVENT BANNER (Requirement 16) ---
function renderSpecialEventBanner() {
  const banner = document.getElementById("dashSpecialEventBanner");
  if (!banner) return;

  const ev = appState.data.specialEvent;
  if (ev && ev.active && ev.type !== "none") {
    banner.classList.remove("hidden");
    const icons = { birthday: "🎉", holiday: "🏖️", exam: "📚", vacation: "✈️" };
    document.getElementById("eventBannerIcon").textContent = icons[ev.type] || "🎉";
    document.getElementById("eventBannerTitle").textContent = ev.name || "Special Family Event Active";
    document.getElementById("eventBannerNote").textContent = ev.note || "Special routine and reward considerations in place.";
  } else {
    banner.classList.add("hidden");
  }
}

// --- RENDER SIBLING COMPETITION CARD (Requirements 7, 8, 10) ---
function renderSiblingCompetitionCard() {
  const card = document.getElementById("cardSiblingCompetition");
  if (!card) return;

  const children = appState.data.children || [];
  const compSettings = appState.data.familySettings || {};
  const isEnabled = compSettings.competitionMode && children.length >= 2;

  if (!isEnabled) {
    card.classList.add("hidden");
    return;
  }

  card.classList.remove("hidden");

  // Calculate scores from approved responsibilities this week
  const scores = children.map(c => ({
    childId: c.id,
    name: c.name,
    avatar: c.avatar,
    score: calculateCompetitionScore(c.id)
  }));

  scores.sort((a, b) => b.score - a.score);
  const currentChild = getCurrentChild();

  let listHTML = "";
  scores.forEach((s, idx) => {
    const isLeading = idx === 0 && s.score > 0;
    listHTML += `
      <div class="comp-item ${isLeading ? 'leading' : ''}">
        <div class="comp-item-left">
          <span class="comp-rank">${idx === 0 && s.score > 0 ? '👑' : `#${idx + 1}`}</span>
          <span>${s.avatar}</span>
          <span class="comp-item-name">${escapeHtml(s.name)}</span>
        </div>
        <div class="comp-item-score">${s.score} pts</div>
      </div>`;
  });

  // Friendly encouragement text (Requirement 10: "You're 7 points behind!" not "YOU ARE LOSING")
  let friendlyMsg = "";
  if (scores.length >= 2) {
    const leader = scores[0];
    const myEntry = scores.find(s => s.childId === currentChild.id);
    if (myEntry) {
      if (myEntry.childId === leader.childId) {
        friendlyMsg = `🌟 You are in the lead! Keep up the great work!`;
      } else {
        const diff = leader.score - myEntry.score;
        friendlyMsg = diff === 0 
          ? `🤝 Tied for 1st place! Both win the bonus!`
          : `🌟 You're only ${diff} points behind ${leader.name}! You can do it!`;
      }
    }
  }

  card.innerHTML = `
    <div class="comp-header">
      <div class="comp-title">
        <span>🏆</span>
        <span>Weekly Family Challenge</span>
      </div>
      <span class="comp-badge-pill">+${compSettings.competitionBonus || 10} ⭐ Bonus</span>
    </div>
    <div class="comp-list">${listHTML}</div>
    <div class="comp-footer-msg">
      <span>${friendlyMsg || "Complete approved responsibilities this week to lead!"}</span>
      ${appState.currentRole === 'parent' ? `<button class="btn btn-warning btn-sm" onclick="endCompetition()" style="padding:0.2rem 0.5rem; font-size:0.75rem;">End Week</button>` : ''}
    </div>`;
}

// --- RENDER FAMILY TEAM CHALLENGE (Requirement 13) ---
function renderFamilyChallengeCard() {
  const card = document.getElementById("cardFamilyChallenge");
  if (!card) return;

  const chal = appState.data.familyChallenge;
  const isEnabled = appState.data.familySettings && appState.data.familySettings.familyChallengesEnabled !== false && chal && chal.enabled;

  if (!isEnabled) {
    card.classList.add("hidden");
    return;
  }

  card.classList.remove("hidden");
  const completed = getFamilyChallengeProgress();
  const target = Number(chal.targetCount) || 50;
  const pct = Math.min(100, Math.round((completed / target) * 100));

  card.innerHTML = `
    <div class="team-header">
      <div class="team-title">
        <span>👨‍👩‍👧</span>
        <span>Family Team Goal</span>
      </div>
      <span class="status-pill ${pct >= 100 ? 'approved' : 'available'}">${pct >= 100 ? '🎉 Goal Reached!' : `${completed} / ${target}`}</span>
    </div>
    <div class="fw-bold mb-1">${escapeHtml(chal.title || "Complete responsibilities together")}</div>
    <div class="team-reward-badge">🎁 Reward: ${escapeHtml(chal.rewardDesc || "Family Movie Night 🎬")}</div>
    <div class="progress-bar-bg" style="height: 10px; border-radius: 9999px;">
      <div class="progress-bar-fill" style="width: ${pct}%; background: linear-gradient(90deg, #10B981, #059669);"></div>
    </div>`;
}

// --- RENDER WEEKLY POINT COMPARISON (Requirement 18) ---
function renderChildComparisonCard() {
  const container = document.getElementById("dashComparisonContainer");
  if (!container) return;

  const children = appState.data.children || [];
  if (children.length < 2) {
    document.getElementById("sectionChildComparison").classList.add("hidden");
    return;
  }
  document.getElementById("sectionChildComparison").classList.remove("hidden");

  let html = `<div class="d-flex flex-wrap gap-3">`;
  children.forEach(c => {
    const pts = calculateCompetitionScore(c.id);
    html += `
      <div class="p-3 bg-light rounded border flex-1" style="min-width: 140px; border-left: 4px solid ${c.color || '#4F46E5'} !important;">
        <div class="d-flex align-center gap-2">
          <span>${c.avatar || '👦'}</span>
          <strong>${escapeHtml(c.name)}</strong>
        </div>
        <div class="mt-2 fs-5 fw-bold" style="color:var(--primary);">${pts} ⭐ earned</div>
        <div class="small text-muted">This week (approved tasks)</div>
      </div>`;
  });
  html += `</div>`;
  container.innerHTML = html;
}

// --- RENDER DASHBOARD ---
function renderDashboard() {
  const child = getCurrentChild();
  if (!child) return;

  const tasks = appState.data.responsibilities.filter(r => r.childId === child.id);
  const rewardReqs = appState.data.rewardRequests.filter(r => r.childId === child.id);
  const txs = appState.data.transactions.filter(t => t.childId === child.id);

  // Parent Banner Updates
  document.getElementById("dashParentChildName").textContent = child.name;
  document.getElementById("dashParentBalance").textContent = `${child.balance} ⭐`;
  document.getElementById("dashChildBalance").textContent = `${child.balance} ⭐`;
  document.getElementById("dashChildGreeting").textContent = `Hi ${child.name}! 👋`;
  
  const isDebt = child.balance < 0;
  const debtBadge = document.getElementById("dashChildDebtWarning");
  if (isDebt) {
    debtBadge.textContent = `⚠️ Point Debt: ${Math.abs(child.balance)} ⭐`;
    debtBadge.classList.remove("hidden");
  } else {
    debtBadge.classList.add("hidden");
  }

  const debtStatusEl = document.getElementById("dashDebtStatus");
  debtStatusEl.textContent = child.allowDebt 
    ? (isDebt ? `⚠️ Debt active (${child.balance}/${child.maxDebt})` : `Max Debt Allowed: ${child.maxDebt} ⭐`)
    : "Debt disabled";

  document.getElementById("dashChildStreakBadge").textContent = `🔥 ${child.streak || 0} day streak`;

  // Pending counts
  const pendingTasksList = appState.data.responsibilities.filter(r => r.status === "pending");
  const pendingRewardsList = appState.data.rewardRequests.filter(r => r.status === "pending");

  document.getElementById("dashPendingTasksCount").textContent = pendingTasksList.length;
  document.getElementById("dashPendingRewardsCount").textContent = pendingRewardsList.length;

  // Batch Approval Buttons state
  const btnApproveAllT = document.getElementById("btnApproveAllTasks");
  if (btnApproveAllT) {
    btnApproveAllT.style.display = pendingTasksList.length > 0 ? "inline-flex" : "none";
    btnApproveAllT.textContent = `✓ Approve All Tasks (${pendingTasksList.length})`;
  }
  const btnApproveAllR = document.getElementById("btnApproveAllRewards");
  if (btnApproveAllR) {
    btnApproveAllR.style.display = pendingRewardsList.length > 0 ? "inline-flex" : "none";
    btnApproveAllR.textContent = `🎁 Approve All Rewards (${pendingRewardsList.length})`;
  }

  // Today progress for selected child
  const completedToday = tasks.filter(r => r.status === "completed").length;
  document.getElementById("dashTodayProgress").textContent = `${completedToday} / ${tasks.length}`;
  const pct = tasks.length > 0 ? Math.round((completedToday / tasks.length) * 100) : 0;
  document.getElementById("dashProgressBar").style.width = `${pct}%`;

  // Render Pending Approvals Container (Parent Dashboard)
  const pendingContainer = document.getElementById("pendingContainer");
  pendingContainer.innerHTML = "";

  if (pendingTasksList.length === 0 && pendingRewardsList.length === 0) {
    pendingContainer.innerHTML = `
      <div class="card p-4 text-muted w-100">
        ✨ All caught up! No responsibilities or reward requests awaiting approval.
      </div>`;
  } else {
    pendingTasksList.forEach(t => {
      const taskChild = appState.data.children.find(c => c.id === t.childId);
      const childName = taskChild ? taskChild.name : "Child";
      const card = document.createElement("div");
      card.className = "task-card pending-card";
      card.innerHTML = `
        <div>
          <div class="task-header">
            <span class="task-category-pill">📋 ${escapeHtml(childName)}</span>
            <span class="task-points-pill">+${t.points} ⭐</span>
          </div>
          <div class="task-title">${escapeHtml(t.title)}</div>
          <div class="task-desc">${escapeHtml(childName)} marked this completed.</div>
          ${t.proofImageUrl ? `
            <div class="proof-preview-wrap">
              <a href="${escapeHtml(t.proofImageUrl)}" target="_blank" rel="noopener noreferrer" class="proof-thumb-link" title="View full proof photo">
                <img src="${escapeHtml(t.proofImageUrl)}" alt="Proof photo for ${escapeHtml(t.title)}" class="proof-thumb">
              </a>
              <div class="proof-meta">
                <span class="small fw-bold">📷 Photo proof attached</span>
                <a href="${escapeHtml(t.proofImageUrl)}" target="_blank" rel="noopener noreferrer" class="small">Open full image ↗</a>
              </div>
            </div>` : ''}
        </div>
        <div class="task-footer">
          <div class="pending-actions">
            <button class="btn btn-success btn-sm" onclick="approveResponsibility('${t.id}')">✓ Approve (+${t.points})</button>
            <button class="btn btn-secondary btn-sm" onclick="rejectResponsibility('${t.id}')">✕ Reject</button>
          </div>
        </div>`;
      pendingContainer.appendChild(card);
    });

    pendingRewardsList.forEach(req => {
      const reqChild = appState.data.children.find(c => c.id === req.childId);
      const childName = reqChild ? reqChild.name : "Child";
      const card = document.createElement("div");
      card.className = "task-card pending-card";
      card.innerHTML = `
        <div>
          <div class="task-header">
            <span class="task-category-pill" style="background:var(--accent-light); color:var(--accent-dark);">🎁 ${escapeHtml(childName)}</span>
            <span class="task-points-pill" style="background:#FEE2E2; color:#DC2626;">-${req.cost} ⭐</span>
          </div>
          <div class="task-title">${escapeHtml(req.rewardName)}</div>
          <div class="task-desc">Requested on ${formatDate(req.requestedAt)}</div>
        </div>
        <div class="task-footer">
          <div class="pending-actions">
            <button class="btn btn-success btn-sm" onclick="approveReward('${req.id}')">✓ Approve (-${req.cost})</button>
            <button class="btn btn-secondary btn-sm" onclick="rejectReward('${req.id}')">✕ Reject</button>
          </div>
        </div>`;
      pendingContainer.appendChild(card);
    });
  }

  // Today's Responsibilities Snippet (Filtered for current child)
  const dashTasksContainer = document.getElementById("dashTodayTasksContainer");
  dashTasksContainer.innerHTML = "";
  if (tasks.length === 0) {
    dashTasksContainer.innerHTML = `<div class="text-muted p-2">No responsibilities assigned yet.</div>`;
  } else {
    tasks.slice(0, 4).forEach(t => {
      const item = document.createElement("div");
      item.className = "card p-3 mb-2 d-flex justify-content-between align-items-center";
      
      let actionBtnHTML = "";
      if (appState.currentRole === "child") {
        if (t.status === "available") {
          actionBtnHTML = `<button class="btn btn-primary btn-sm" onclick="markResponsibilityComplete('${t.id}')">Mark Done</button>`;
        } else if (t.status === "pending") {
          actionBtnHTML = `<span class="status-pill pending">⏳ Pending</span>`;
        } else {
          actionBtnHTML = `<span class="status-pill approved">✓ Done</span>`;
        }
      } else {
        actionBtnHTML = `<span class="status-pill ${t.status}">${t.status.toUpperCase()}</span>`;
      }

      item.innerHTML = `
        <div>
          <div class="fw-bold">${escapeHtml(t.title)}</div>
          <div class="text-muted small">${t.category} • +${t.points} ⭐</div>
        </div>
        <div>${actionBtnHTML}</div>`;
      dashTasksContainer.appendChild(item);
    });
  }

  // Featured Rewards Snippet (Available rewards)
  const dashRewardsContainer = document.getElementById("dashFeaturedRewardsContainer");
  dashRewardsContainer.innerHTML = "";
  appState.data.rewards.filter(r => r.active !== false).slice(0, 3).forEach(r => {
    const card = document.createElement("div");
    card.className = "reward-card p-3";
    card.innerHTML = `
      <div class="reward-icon-large">${r.icon || '🎁'}</div>
      <div class="reward-name">${escapeHtml(r.name)}</div>
      <div class="reward-cost-badge">${r.cost} ⭐</div>
      ${appState.currentRole === 'child' ? `<button class="btn btn-primary btn-sm w-100 mt-2" onclick="requestReward('${r.id}')">Request</button>` : ''}`;
    dashRewardsContainer.appendChild(card);
  });

  // Today's Routine Snippet (Filtered for current child)
  const routineSnippet = document.getElementById("dashRoutineSnippet");
  routineSnippet.innerHTML = "";
  const childRoutines = appState.data.routineItems.filter(i => !i.childId || i.childId === child.id);
  childRoutines.slice(0, 4).forEach(rout => {
    const rEl = document.createElement("div");
    rEl.className = "d-flex justify-content-between align-items-center p-2 mb-1 border-bottom";
    rEl.innerHTML = `
      <span class="timeline-time" style="width:75px">${rout.time}</span>
      <span class="fw-bold flex-1">${escapeHtml(rout.title)}</span>
      <span class="text-muted small">${rout.duration || ''}</span>`;
    routineSnippet.appendChild(rEl);
  });

  // Recent Transactions Stream (Filtered for current child)
  const dashTxList = document.getElementById("dashRecentTransactions");
  dashTxList.innerHTML = "";
  if (txs.length === 0) {
    dashTxList.innerHTML = `<div class="text-muted p-3">No transactions recorded yet.</div>`;
  } else {
    txs.slice(0, 5).forEach(tx => {
      const row = document.createElement("div");
      row.className = "d-flex justify-content-between align-items-center p-3 border-bottom";
      const isPos = tx.amount >= 0;
      row.innerHTML = `
        <div>
          <div class="fw-bold">${escapeHtml(tx.description)}</div>
          <div class="text-muted small">${formatDate(tx.date)}</div>
        </div>
        <div class="${isPos ? 'amount-positive' : 'amount-negative'}">
          ${isPos ? '+' : ''}${tx.amount} ⭐
        </div>`;
      dashTxList.appendChild(row);
    });
  }

  // Render weekly point comparison
  renderChildComparisonCard();
}

// --- RENDER RESPONSIBILITIES TAB ---
function renderResponsibilities() {
  const container = document.getElementById("responsibilitiesGrid");
  container.innerHTML = "";

  const child = getCurrentChild();
  const catFilter = document.getElementById("respFilterCategory").value;
  const statusFilter = document.getElementById("respFilterStatus").value;
  const searchInput = document.getElementById("respSearchInput");
  const searchQuery = searchInput ? searchInput.value.toLowerCase().trim() : "";

  let filtered = appState.data.responsibilities.filter(r => {
    if (r.childId !== child.id) return false;
    if (catFilter !== "all" && r.category !== catFilter) return false;
    if (statusFilter !== "all" && r.status !== statusFilter) return false;
    if (searchQuery) {
      const matchTitle = (r.title || "").toLowerCase().includes(searchQuery);
      const matchDesc = (r.description || "").toLowerCase().includes(searchQuery);
      const matchNotes = (r.parentNotes || "").toLowerCase().includes(searchQuery);
      if (!matchTitle && !matchDesc && !matchNotes) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="card p-4 text-muted w-100">No responsibilities match for ${child.name}.</div>`;
    return;
  }

  filtered.forEach(t => {
    const card = document.createElement("div");
    card.className = "task-card";
    
    let statusBadgeHTML = "";
    if (t.status === "available") statusBadgeHTML = `<span class="status-pill available">Available</span>`;
    else if (t.status === "pending") statusBadgeHTML = `<span class="status-pill pending">⏳ Pending Approval</span>`;
    else statusBadgeHTML = `<span class="status-pill approved">✓ Completed</span>`;

    let actionBtnHTML = "";
    if (appState.currentRole === "child") {
      if (t.status === "available") {
        actionBtnHTML = `
          <button class="btn btn-secondary btn-sm" onclick="triggerProofPhotoUpload('${t.id}')" title="Upload photo proof">${t.proofImageUrl ? "🔄 Photo" : "📷 Proof"}</button>
          <button class="btn btn-primary btn-sm" onclick="markResponsibilityComplete('${t.id}')">Mark Complete</button>`;
      } else if (t.status === "pending") {
        actionBtnHTML = `<button class="btn btn-secondary btn-sm w-100" disabled>Waiting for Parent</button>`;
      } else {
        actionBtnHTML = `<button class="btn btn-success btn-sm w-100" disabled>✓ Completed</button>`;
      }
    } else {
      if (t.status === "pending") {
        actionBtnHTML = `
          <button class="btn btn-success btn-sm" onclick="approveResponsibility('${t.id}')">Approve</button>
          <button class="btn btn-secondary btn-sm" onclick="rejectResponsibility('${t.id}')">Reject</button>`;
      } else {
        actionBtnHTML = `
          <button class="btn btn-secondary btn-sm" onclick="openEditRespModal('${t.id}')">Edit</button>
          <button class="btn btn-outline-danger btn-sm" onclick="deleteResponsibility('${t.id}')">Delete</button>`;
      }
    }

    const canRemoveProof = appState.currentRole === "child" && t.status === "available" && t.proofImageUrl;

    card.innerHTML = `
      <div>
        <div class="task-header">
          <span class="task-category-pill">${t.category}</span>
          <span class="task-points-pill">+${t.points} ⭐</span>
        </div>
        <div class="task-title">${escapeHtml(t.title)}</div>
        <div class="task-desc">${escapeHtml(t.description || '')}</div>
        <div class="task-meta">
          <span>⏰ Deadline: ${t.deadline || 'Anytime'}</span>
          <span>🔄 ${t.frequency}</span>
        </div>
        ${t.parentNotes ? `<div class="task-note">📌 <strong>Parent Note:</strong> ${escapeHtml(t.parentNotes)}</div>` : ''}
        ${t.proofImageUrl ? `
          <div class="proof-preview-wrap">
            <a href="${escapeHtml(t.proofImageUrl)}" target="_blank" rel="noopener noreferrer" class="proof-thumb-link" title="View full proof photo">
              <img src="${escapeHtml(t.proofImageUrl)}" alt="Proof photo for ${escapeHtml(t.title)}" class="proof-thumb">
            </a>
            <div class="proof-meta">
              <span class="small fw-bold">📷 Photo proof</span>
              <a href="${escapeHtml(t.proofImageUrl)}" target="_blank" rel="noopener noreferrer" class="small">Open full image ↗</a>
            </div>
            ${canRemoveProof ? `<button type="button" class="proof-remove-btn" onclick="removeTaskProof('${t.id}')" title="Remove photo">&times;</button>` : ''}
          </div>` : ''}
      </div>
      <div class="task-footer">
        <div>${statusBadgeHTML}</div>
        <div class="d-flex gap-2">${actionBtnHTML}</div>
      </div>`;
    container.appendChild(card);
  });
}

// --- RENDER ROUTINE TAB ---
function renderRoutine() {
  const timeline = document.getElementById("routineTimeline");
  timeline.innerHTML = "";

  const child = getCurrentChild();
  const items = appState.data.routineItems.filter(i => !i.childId || i.childId === child.id);

  if (items.length === 0) {
    timeline.innerHTML = `<div class="text-muted p-3">No routine items set for ${child.name}.</div>`;
    return;
  }

  items.forEach(item => {
    const node = document.createElement("div");
    node.className = "timeline-item";
    
    node.innerHTML = `
      <div class="timeline-node">${item.points > 0 ? '⭐' : '⏰'}</div>
      <div class="timeline-card">
        <div>
          <div class="timeline-time">${item.time} ${item.duration ? `(${item.duration})` : ''}</div>
          <div class="timeline-title">${escapeHtml(item.title)}</div>
          <div class="timeline-desc">${escapeHtml(item.description || '')}</div>
          ${item.parentNotes ? `<div class="task-note mt-2">📌 <strong>Note:</strong> ${escapeHtml(item.parentNotes)}</div>` : ''}
        </div>
        <div class="parent-only d-flex gap-2">
          <button class="btn btn-secondary btn-sm" onclick="openEditRoutineModal('${item.id}')">Edit</button>
          <button class="btn btn-outline-danger btn-sm" onclick="deleteRoutineItem('${item.id}')">Delete</button>
        </div>
      </div>`;
    timeline.appendChild(node);
  });
}

// --- RENDER REWARDS TAB (Requirements 4, 5, 6) ---
function renderRewards() {
  const container = document.getElementById("rewardsGrid");
  container.innerHTML = "";

  const child = getCurrentChild();
  document.getElementById("rewardsChildName").textContent = child.name;
  document.getElementById("rewardsTabBalance").textContent = `${child.balance} ⭐`;

  // Update Category Filter Buttons Active Class
  document.querySelectorAll(".reward-filter-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.category === appState.rewardFilterCategory);
  });

  // Pending queue for Parent
  const pendingQueue = document.getElementById("rewardsPendingQueue");
  const pendingList = document.getElementById("rewardsPendingList");
  const pendingReqs = appState.data.rewardRequests.filter(r => r.status === "pending");

  if (pendingReqs.length > 0 && appState.currentRole === "parent") {
    pendingQueue.classList.remove("hidden");
    pendingList.innerHTML = "";
    pendingReqs.forEach(req => {
      const reqChild = appState.data.children.find(c => c.id === req.childId);
      const item = document.createElement("div");
      item.className = "d-flex justify-content-between align-items-center p-2 mb-2 bg-white rounded border";
      item.innerHTML = `
        <div>
          <strong>${escapeHtml(req.rewardName)}</strong>
          <span class="badge badge-warning ms-1">${reqChild ? reqChild.name : 'Child'}</span>
          <div class="small text-muted">Cost: ${req.cost} ⭐ • Requested: ${formatDate(req.requestedAt)}</div>
        </div>
        <div class="d-flex gap-2">
          <button class="btn btn-success btn-sm" onclick="approveReward('${req.id}')">Approve (-${req.cost})</button>
          <button class="btn btn-secondary btn-sm" onclick="rejectReward('${req.id}')">Reject</button>
        </div>`;
      pendingList.appendChild(item);
    });
  } else {
    pendingQueue.classList.add("hidden");
  }

  // Filter rewards by category & search query
  let rewards = appState.data.rewards;
  if (appState.rewardFilterCategory !== "all") {
    rewards = rewards.filter(r => r.category === appState.rewardFilterCategory);
  }

  const searchInput = document.getElementById("rewardSearchInput");
  const searchQuery = searchInput ? searchInput.value.toLowerCase().trim() : "";
  if (searchQuery) {
    rewards = rewards.filter(r => 
      (r.name || "").toLowerCase().includes(searchQuery) ||
      (r.description || "").toLowerCase().includes(searchQuery) ||
      (r.category || "").toLowerCase().includes(searchQuery)
    );
  }

  if (rewards.length === 0) {
    container.innerHTML = `<div class="card p-4 text-muted w-100">No rewards match "${escapeHtml(searchQuery || appState.rewardFilterCategory)}".</div>`;
    return;
  }

  // Separate Family Rewards vs Default Rewards (Requirement 4)
  const familyRewards = rewards.filter(r => r.isDefault === false);
  const defaultRewards = rewards.filter(r => r.isDefault !== false);

  function createRewardCard(r) {
    const card = document.createElement("div");
    const isInactive = r.active === false;
    card.className = `reward-card ${isInactive ? 'reward-disabled' : ''}`;

    const effortEstimate = getEffortDaysEstimate(r.cost);
    const isGoal = child && child.savingsGoalRewardId === r.id;

    let actionBtnHTML = "";
    if (appState.currentRole === "child") {
      if (isInactive) {
        actionBtnHTML = `<button class="btn btn-secondary btn-sm w-100" disabled>🔴 Currently Unavailable</button>`;
      } else {
        actionBtnHTML = `
          <button class="btn btn-primary btn-sm flex-1" onclick="requestReward('${r.id}')">Request</button>
          <button class="btn ${isGoal ? 'btn-success' : 'btn-secondary'} btn-sm" onclick="setSavingsGoal('${r.id}')" title="${isGoal ? 'Your active savings goal' : 'Set as personal savings goal'}">
            ${isGoal ? '🎯 Goal ✓' : '🎯 Goal'}
          </button>`;
      }
    } else {
      actionBtnHTML = `
        <button class="btn btn-secondary btn-sm flex-1" onclick="openEditRewardModal('${r.id}')">Edit</button>
        <button class="btn btn-sm ${isInactive ? 'btn-success' : 'btn-warning'}" onclick="toggleRewardActive('${r.id}')" title="Toggle active status">
          ${isInactive ? 'Enable 🟢' : 'Disable 🔴'}
        </button>
        <button class="btn btn-outline-danger btn-sm" onclick="deleteReward('${r.id}')">Delete</button>`;
    }

    card.innerHTML = `
      <div>
        <div class="d-flex justify-between align-center mb-2">
          <span class="reward-type-pill ${r.isDefault ? 'reward-type-default' : 'reward-type-family'}">${r.isDefault ? 'DEFAULT' : 'FAMILY REWARD'}</span>
          <span class="reward-status-indicator ${isInactive ? 'reward-status-disabled' : 'reward-status-active'}">
            ${isInactive ? '🔴 Disabled' : '🟢 Available'}
          </span>
        </div>
        <div class="reward-icon-large">${r.icon || '🎁'}</div>
        <div class="reward-name">${escapeHtml(r.name)}</div>
        <div class="reward-desc">${escapeHtml(r.description || '')}</div>
        <div class="reward-cost-badge">${r.cost} ⭐</div>
        <div class="reward-effort-tag">⏱️ Takes ${effortEstimate}</div>
        ${r.dailyLimit ? `<div class="small text-muted mt-1">Daily Limit: ${r.dailyLimit}</div>` : ''}
        ${r.weeklyLimit ? `<div class="small text-muted">Weekly Limit: ${r.weeklyLimit}</div>` : ''}
      </div>
      <div class="d-flex gap-2 mt-3">${actionBtnHTML}</div>`;
    return card;
  }

  // Render Family Rewards first if present
  if (familyRewards.length > 0) {
    const famHeader = document.createElement("div");
    famHeader.className = "w-100 reward-section-divider";
    famHeader.innerHTML = `
      <span class="reward-section-title">🌟 FAMILY REWARDS (${familyRewards.length})</span>
      <div class="reward-section-line"></div>`;
    container.appendChild(famHeader);

    familyRewards.forEach(r => container.appendChild(createRewardCard(r)));
  }

  // Render Default Rewards
  if (defaultRewards.length > 0) {
    const defHeader = document.createElement("div");
    defHeader.className = "w-100 reward-section-divider";
    defHeader.innerHTML = `
      <span class="reward-section-title">📦 DEFAULT REWARDS (${defaultRewards.length})</span>
      <div class="reward-section-line"></div>`;
    container.appendChild(defHeader);

    defaultRewards.forEach(r => container.appendChild(createRewardCard(r)));
  }
}

// --- RENDER CHILD PROFILE & ACHIEVEMENTS TAB (Requirements 14, 15, 17) ---
function renderProfileAndStreaks() {
  const child = getCurrentChild();
  if (!child) return;

  document.getElementById("profileHeadingName").textContent = `${child.name}'s Profile & Achievements`;

  // Hero Card
  const heroContainer = document.getElementById("childProfileHero");
  const completedCount = appState.data.responsibilities.filter(r => r.childId === child.id && r.status === "completed").length;
  const weeklyEarned = calculateCompetitionScore(child.id);
  const redemptionsCount = appState.data.rewardRequests.filter(r => r.childId === child.id && r.status === "approved").length;

  heroContainer.innerHTML = `
    <div class="d-flex align-center gap-3">
      <div class="profile-avatar-large" style="border-color:${child.color || '#4F46E5'};">${child.avatar || '👦'}</div>
      <div>
        <h2 class="mb-1">${escapeHtml(child.name)}</h2>
        <div class="text-muted small">${child.age ? `Age: ${child.age} • ` : ''}Member of ${escapeHtml(appState.data.family.name || 'Family')}</div>
        <div class="mt-2">
          <span class="streak-pill">🔥 ${child.streak || 0} Day Streak</span>
        </div>
      </div>
    </div>
    <div class="profile-stats-chips">
      <div class="profile-chip">
        <div class="profile-chip-val">${child.balance} ⭐</div>
        <div class="profile-chip-lbl">Current Balance</div>
      </div>
      <div class="profile-chip">
        <div class="profile-chip-val">+${weeklyEarned} ⭐</div>
        <div class="profile-chip-lbl">Earned This Week</div>
      </div>
      <div class="profile-chip">
        <div class="profile-chip-val">${completedCount}</div>
        <div class="profile-chip-lbl">Completed Tasks</div>
      </div>
      <div class="profile-chip">
        <div class="profile-chip-val">${redemptionsCount}</div>
        <div class="profile-chip-lbl">Rewards Redeemed</div>
      </div>
    </div>`;

  // Achievements Grid
  const achContainer = document.getElementById("achievementsGrid");
  achContainer.innerHTML = "";

  const unlockedIds = (child.achievements || []).map(a => a.id);

  ACHIEVEMENTS_DEFINITIONS.forEach(def => {
    const isUnlocked = unlockedIds.includes(def.id);
    const card = document.createElement("div");
    card.className = `achievement-card ${isUnlocked ? 'unlocked' : 'locked'}`;
    
    card.innerHTML = `
      <div class="achievement-icon">${def.icon}</div>
      <div class="achievement-body">
        <div class="achievement-title">${escapeHtml(def.title)}</div>
        <div class="achievement-desc">${escapeHtml(def.desc)}</div>
        <div class="d-flex justify-between align-center">
          <span class="achievement-reward-tag">+${def.bonus} ⭐ Bonus</span>
          <span class="small ${isUnlocked ? 'text-success fw-bold' : 'text-muted'}">${isUnlocked ? '✓ Unlocked' : '🔒 Locked'}</span>
        </div>
      </div>`;
    achContainer.appendChild(card);
  });
}

// --- RENDER POINTS HISTORY TAB ---
function renderHistory() {
  const tbody = document.getElementById("historyTableBody");
  tbody.innerHTML = "";

  const child = getCurrentChild();
  const filterType = document.getElementById("historyFilterType").value;

  // Filter transactions for current child
  let txs = appState.data.transactions.filter(t => t.childId === child.id);

  if (filterType !== "all") {
    txs = txs.filter(t => t.type === filterType);
  }

  if (txs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted">No transactions found for ${child.name}.</td></tr>`;
    return;
  }

  txs.forEach(tx => {
    const tr = document.createElement("tr");
    const isPos = tx.amount >= 0;
    tr.innerHTML = `
      <td>${formatDate(tx.date)}</td>
      <td><span class="status-pill ${isPos ? 'approved' : 'rejected'}">${tx.type.replace('_', ' ')}</span></td>
      <td>${escapeHtml(tx.description)}</td>
      <td class="${isPos ? 'amount-positive' : 'amount-negative'}">${isPos ? '+' : ''}${tx.amount} ⭐</td>
      <td class="fw-bold">${tx.balanceAfter} ⭐</td>`;
    tbody.appendChild(tr);
  });
}

// --- RENDER STATISTICS TAB ---
function renderStatistics() {
  const child = getCurrentChild();
  const txs = appState.data.transactions.filter(t => t.childId === child.id);
  const now = Date.now();
  const oneWeekMs = 7 * 24 * 60 * 60 * 1000;

  let earnedWeek = 0;
  let spentWeek = 0;

  txs.forEach(tx => {
    const txTime = new Date(tx.date).getTime();
    if (now - txTime <= oneWeekMs) {
      if (tx.amount > 0) earnedWeek += tx.amount;
      else spentWeek += Math.abs(tx.amount);
    }
  });

  document.getElementById("statEarnedThisWeek").textContent = `+${earnedWeek} ⭐`;
  document.getElementById("statSpentThisWeek").textContent = `-${spentWeek} ⭐`;

  // Completion Rate
  const tasks = appState.data.responsibilities.filter(r => r.childId === child.id);
  const completedCount = tasks.filter(t => t.status === "completed").length;
  const rate = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;
  document.getElementById("statCompletionRate").textContent = `${rate}%`;

  // Top Reward
  const rewardCounts = {};
  appState.data.rewardRequests.filter(r => r.childId === child.id && r.status === "approved").forEach(req => {
    rewardCounts[req.rewardName] = (rewardCounts[req.rewardName] || 0) + 1;
  });

  let topReward = "None";
  let maxCount = 0;
  for (const [name, count] of Object.entries(rewardCounts)) {
    if (count > maxCount) {
      maxCount = count;
      topReward = name;
    }
  }

  document.getElementById("statTopReward").textContent = topReward;
  document.getElementById("statTopRewardCount").textContent = `${maxCount} redemptions`;

  // Category Breakdown
  const catList = document.getElementById("statsCategoryList");
  catList.innerHTML = "";

  const categoryTotals = {};
  tasks.forEach(t => {
    categoryTotals[t.category] = (categoryTotals[t.category] || 0) + t.points;
  });

  for (const [cat, pts] of Object.entries(categoryTotals)) {
    const row = document.createElement("div");
    row.className = "d-flex justify-content-between p-2 border-bottom";
    row.innerHTML = `<span class="fw-bold">${cat}</span><span>${pts} ⭐ max total</span>`;
    catList.appendChild(row);
  }

  // Economy Health Assessment
  const healthEl = document.getElementById("statsEconomyHealth");
  const dailyRate = getAverageDailyEarningRate();
  healthEl.innerHTML = `
    <div class="alert alert-info">
      📊 <strong>Current Earning Potential for ${child.name}:</strong> ~${dailyRate} points/day.<br>
      This represents a healthy baseline where rewards costing 40–60 points require about 1 day of solid responsibility completion.
    </div>`;
}

// --- RENDER FAMILY SETTINGS TAB (Requirements 1, 2, 7, 13, 19) ---
function renderSettings() {
  const child = getCurrentChild();
  if (!child) return;
  const children = appState.data.children || [];
  const settings = appState.data.familySettings || {};

  document.getElementById("familyTitleName").textContent = appState.data.family.name || "Family";
  document.getElementById("debtChildName").textContent = child.name;
  document.getElementById("adjTargetChildName").textContent = child.name;
  document.getElementById("checkAllowDebt").checked = child.allowDebt;
  document.getElementById("inputMaxDebt").value = child.maxDebt;

  const famCodeEl = document.getElementById("settingsFamilyCode");
  if (famCodeEl) famCodeEl.textContent = appState.data.family.familyCode || "FAM-0000";
  const devModeEl = document.getElementById("selectDeviceMode");
  if (devModeEl) devModeEl.value = appState.data.family.deviceMode || "same_device";
  updateSyncStatusUI(firebaseReady ? "☁️ Cloud Synced" : "💾 Local Storage", firebaseReady);

  // Render Children Management List
  const listContainer = document.getElementById("settingsChildrenList");
  listContainer.innerHTML = "";

  children.forEach(c => {
    const item = document.createElement("div");
    item.className = "p-3 bg-light rounded border d-flex justify-between align-center";
    item.innerHTML = `
      <div class="d-flex align-center gap-3">
        <span style="font-size: 1.75rem;">${c.avatar || '👦'}</span>
        <div>
          <div class="fw-bold">${escapeHtml(c.name)} ${c.age ? `<span class="text-muted small">(${c.age} yrs)</span>` : ''}</div>
          <div class="small text-muted">
            Balance: ${c.balance} ⭐ • Theme: <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${c.color || '#4F46E5'};"></span> • Account: 
            <span class="${c.childAccountEnabled ? 'text-success fw-bold' : 'text-danger'}">${c.childAccountEnabled ? 'Enabled (Child Mode ON)' : 'Disabled (Parent Only)'}</span>
          </div>
        </div>
      </div>
      <div class="d-flex gap-2">
        <button class="btn btn-secondary btn-sm" onclick="openEditChildModal('${c.id}')">Edit</button>
        ${children.length > 1 ? `<button class="btn btn-outline-danger btn-sm" onclick="removeChild('${c.id}')">Remove</button>` : ''}
      </div>`;
    listContainer.appendChild(item);
  });

  // Sibling Competition Controls
  const compBox = document.getElementById("settingsCompetitionBox");
  if (children.length < 2) {
    compBox.style.opacity = "0.6";
  } else {
    compBox.style.opacity = "1";
  }
  document.getElementById("checkCompetitionEnabled").checked = settings.competitionMode && children.length >= 2;
  document.getElementById("selectCompetitionBonus").value = String(settings.competitionBonus || 10);

  // Team Challenge Preview
  const chal = appState.data.familyChallenge || {};
  document.getElementById("checkFamilyChallengeEnabled").checked = settings.familyChallengesEnabled !== false && chal.enabled;
  document.getElementById("previewChallengeTitle").textContent = chal.title || "Family Challenge";
  document.getElementById("previewChallengeReward").textContent = chal.rewardDesc || "Family Movie Night 🎬";

  // Feature Controls
  document.getElementById("checkStreaksEnabled").checked = settings.streaksEnabled !== false;
  document.getElementById("checkAchievementsEnabled").checked = settings.achievementsEnabled !== false;
  document.getElementById("checkRequireRewardApproval").checked = settings.requireRewardApproval !== false;

  // Special Event Status
  const ev = appState.data.specialEvent;
  const statusEl = document.getElementById("eventStatusText");
  if (ev && ev.active && ev.type !== "none") {
    statusEl.innerHTML = `<strong>Active Event:</strong> ${escapeHtml(ev.name || ev.type)} — <em>${escapeHtml(ev.note || '')}</em>`;
  } else {
    statusEl.textContent = "No special family event is currently active.";
  }
}

// ==========================================================================
// 12. MODALS, EVENT LISTENERS & INITIALIZATION
// ==========================================================================

function setupEventListeners() {
  // Navigation tabs
  document.querySelectorAll(".nav-link").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Switch tab buttons in content
  document.addEventListener("click", e => {
    const switchBtn = e.target.closest(".switch-tab-btn");
    if (switchBtn) {
      e.preventDefault();
      switchTab(switchBtn.dataset.targetTab);
    }
  });

  // Role toggle
  document.getElementById("btnRoleParent").addEventListener("click", () => switchRole("parent"));
  document.getElementById("btnRoleChild").addEventListener("click", () => switchRole("child"));

  // Mobile menu
  const sidebar = document.getElementById("appSidebar");
  const backdrop = document.getElementById("sidebarBackdrop");
  document.getElementById("mobileMenuBtn").addEventListener("click", () => {
    sidebar.classList.toggle("active");
    backdrop.classList.toggle("active");
  });
  backdrop.addEventListener("click", () => {
    sidebar.classList.remove("active");
    backdrop.classList.remove("active");
  });

  // Family Setup Wizard & Cloud Controls
  const btnSetupWizard = document.getElementById("btnOpenSetupWizard");
  if (btnSetupWizard) {
    btnSetupWizard.addEventListener("click", () => openOnboardingModal(true));
  }

  const btnOpenAbout = document.getElementById("btnOpenAbout");
  if (btnOpenAbout) {
    btnOpenAbout.addEventListener("click", () => openModal("modalAbout"));
  }

  const btnStartFresh = document.getElementById("btnStartFresh");
  if (btnStartFresh) {
    btnStartFresh.addEventListener("click", () => {
      if (confirm("Clear current family data on this device and restart the Welcome Setup Wizard?")) {
        startFreshSetup();
      }
    });
  }

  const btnCopyCode = document.getElementById("btnCopyFamilyCode");
  if (btnCopyCode) {
    btnCopyCode.addEventListener("click", () => {
      const code = appState.data.family.familyCode || "";
      if (navigator.clipboard && code) {
        navigator.clipboard.writeText(code).then(() => showToast(`Copied Family Code: ${code} 📋`));
      } else {
        showToast(`Family Code: ${code}`);
      }
    });
  }

  const selectDeviceMode = document.getElementById("selectDeviceMode");
  if (selectDeviceMode) {
    selectDeviceMode.addEventListener("change", e => {
      appState.data.family.deviceMode = e.target.value;
      saveAppState();
      showToast(`Device mode updated to ${e.target.value === "remote_child" ? "Remote Child Accounts 📱" : "Same Device 🏠"}`);
    });
  }

  setupOnboardingListeners();

  // Quick Bonus / Deduct Buttons
  document.getElementById("btnQuickBonus").addEventListener("click", () => openAdjustmentModal("bonus"));
  document.getElementById("btnQuickDeduct").addEventListener("click", () => openAdjustmentModal("penalty"));
  document.getElementById("btnSettingsBonus").addEventListener("click", () => openAdjustmentModal("bonus"));
  document.getElementById("btnSettingsDeduct").addEventListener("click", () => openAdjustmentModal("penalty"));

  // Filter dropdowns
  document.getElementById("respFilterCategory").addEventListener("change", renderResponsibilities);
  document.getElementById("respFilterStatus").addEventListener("change", renderResponsibilities);
  document.getElementById("historyFilterType").addEventListener("change", renderHistory);

  // Reward Category Filter Pills (Requirement 5)
  document.querySelectorAll(".reward-filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      appState.rewardFilterCategory = btn.dataset.category;
      renderRewards();
    });
  });

  // Add Child Buttons (Requirements 1 & 25)
  document.getElementById("btnQuickAddChild").addEventListener("click", () => openEditChildModal(null));
  document.getElementById("btnSettingsAddChild").addEventListener("click", () => openEditChildModal(null));
  document.getElementById("btnAddNewChildModal").addEventListener("click", () => openEditChildModal(null));

  // Form Child Submission
  document.getElementById("formChild").addEventListener("submit", e => {
    e.preventDefault();
    const id = document.getElementById("childFormId").value;
    const name = document.getElementById("childNameInput").value;
    const avatar = document.getElementById("childAvatarInput").value;
    const age = document.getElementById("childAgeInput").value;
    const color = document.getElementById("childColorInput").value;
    const enabled = document.getElementById("childAccountEnabledInput").checked;
    const pinEl = document.getElementById("childPinInput");
    const pin = pinEl ? pinEl.value.trim() : "";

    if (id) {
      // Edit existing child
      const child = appState.data.children.find(c => c.id === id);
      if (child) {
        child.name = name.trim();
        child.avatar = avatar;
        child.age = age ? Number(age) : null;
        child.color = color;
        child.childAccountEnabled = enabled;
        child.pin = pin || null;
        showToast(`Updated ${child.name}'s profile!`);
      }
    } else {
      // Create new child
      addChild({
        name: name,
        avatar: avatar,
        age: age,
        color: color,
        childAccountEnabled: enabled,
        pin: pin || null
      });
    }

    saveAppState();
    renderAll();
    closeModal("modalChild");
  });

  // Sibling Competition Settings Changes (Requirement 7 & 8)
  document.getElementById("checkCompetitionEnabled").addEventListener("change", e => {
    if (e.target.checked && appState.data.children.length < 2) {
      alert("Sibling Competition requires at least 2 children in the family!");
      e.target.checked = false;
      return;
    }
    appState.data.familySettings.competitionMode = e.target.checked;
    appState.data.competition.enabled = e.target.checked;
    saveAppState();
    renderAll();
    showToast(`Competition mode ${e.target.checked ? 'Enabled 🏆' : 'Disabled'}.`);
  });

  document.getElementById("selectCompetitionBonus").addEventListener("change", e => {
    appState.data.familySettings.competitionBonus = Number(e.target.value);
    appState.data.competition.bonus = Number(e.target.value);
    saveAppState();
    renderAll();
    showToast(`Weekly winner bonus set to ${e.target.value} ⭐.`);
  });

  document.getElementById("btnEndCompetitionWeek").addEventListener("click", endCompetition);
  document.getElementById("btnViewCompHistory").addEventListener("click", openCompetitionHistoryModal);

  // Team Challenge Configuration
  document.getElementById("checkFamilyChallengeEnabled").addEventListener("change", e => {
    appState.data.familySettings.familyChallengesEnabled = e.target.checked;
    appState.data.familyChallenge.enabled = e.target.checked;
    saveAppState();
    renderAll();
  });

  document.getElementById("btnEditFamilyChallenge").addEventListener("click", openFamilyChallengeModal);
  document.getElementById("formChallenge").addEventListener("submit", e => {
    e.preventDefault();
    createFamilyChallenge({
      title: document.getElementById("challengeTitleInput").value,
      targetCount: Number(document.getElementById("challengeTargetInput").value),
      timePeriod: document.getElementById("challengePeriodInput").value,
      rewardDesc: document.getElementById("challengeRewardInput").value
    });
    closeModal("modalChallenge");
  });

  // Feature Toggles (Requirement 19)
  document.getElementById("checkStreaksEnabled").addEventListener("change", e => {
    appState.data.familySettings.streaksEnabled = e.target.checked;
    saveAppState();
    renderAll();
  });

  document.getElementById("checkAchievementsEnabled").addEventListener("change", e => {
    appState.data.familySettings.achievementsEnabled = e.target.checked;
    saveAppState();
    renderAll();
  });

  document.getElementById("checkRequireRewardApproval").addEventListener("change", e => {
    appState.data.familySettings.requireRewardApproval = e.target.checked;
    saveAppState();
    renderAll();
  });

  // Economy rules for selected child
  document.getElementById("formEconomySettings").addEventListener("submit", e => {
    e.preventDefault();
    const child = getCurrentChild();
    child.allowDebt = document.getElementById("checkAllowDebt").checked;
    child.maxDebt = Number(document.getElementById("inputMaxDebt").value);
    saveAppState();
    renderAll();
    showToast(`Debt settings updated for ${child.name}!`);
  });

  // Special Event Manager (Requirement 16)
  const eventBtn = document.getElementById("btnConfigureSpecialEvent");
  if (eventBtn) eventBtn.addEventListener("click", openSpecialEventModal);
  const manageEvBtn = document.getElementById("btnManageSpecialEvent");
  if (manageEvBtn) manageEvBtn.addEventListener("click", openSpecialEventModal);

  document.getElementById("formSpecialEvent").addEventListener("submit", e => {
    e.preventDefault();
    const type = document.getElementById("eventTypeInput").value;
    const name = document.getElementById("eventNameInput").value;
    const notes = document.getElementById("eventNotesInput").value;

    appState.data.specialEvent = {
      active: type !== "none",
      type: type,
      name: name || (type === "none" ? "" : "Special Event"),
      note: notes
    };

    saveAppState();
    renderAll();
    closeModal("modalSpecialEvent");
    showToast(type === "none" ? "Event mode cleared." : `Event "${name || type}" activated! 🎉`);
  });

  // Responsibility Modal Setup
  document.getElementById("btnAddResponsibility").addEventListener("click", () => openEditRespModal(null));
  document.getElementById("formResponsibility").addEventListener("submit", e => {
    e.preventDefault();
    const formData = {
      id: document.getElementById("respId").value || null,
      title: document.getElementById("respTitleInput").value,
      description: document.getElementById("respDescInput").value,
      points: Number(document.getElementById("respPointsInput").value),
      category: document.getElementById("respCategoryInput").value,
      frequency: document.getElementById("respFrequencyInput").value,
      deadline: document.getElementById("respDeadlineInput").value,
      parentNotes: document.getElementById("respParentNotesInput").value,
      parentApprovalRequired: document.getElementById("respApprovalRequiredInput").checked
    };
    createOrUpdateResponsibility(formData);
    closeModal("modalResponsibility");
  });

  // Dynamic economy warning in Responsibility modal
  document.getElementById("respPointsInput").addEventListener("input", e => {
    const pts = Number(e.target.value);
    const warnBanner = document.getElementById("respEconomyWarning");
    if (pts > 30) {
      warnBanner.classList.remove("hidden");
    } else {
      warnBanner.classList.add("hidden");
    }
  });

  // Custom Reward Modal Setup (Requirement 4, 5, 6)
  document.getElementById("btnAddReward").addEventListener("click", () => openEditRewardModal(null));
  document.getElementById("formReward").addEventListener("submit", e => {
    e.preventDefault();
    const id = document.getElementById("rewardId").value || null;
    const formData = {
      name: document.getElementById("rewardNameInput").value,
      icon: document.getElementById("rewardIconInput").value || "🎁",
      description: document.getElementById("rewardDescInput").value,
      cost: Number(document.getElementById("rewardCostInput").value),
      category: document.getElementById("rewardCategoryInput").value,
      dailyLimit: document.getElementById("rewardDailyLimitInput").value || null,
      weeklyLimit: document.getElementById("rewardWeeklyLimitInput").value || null,
      active: document.getElementById("rewardActiveInput").checked
    };

    if (id) {
      editReward(id, formData);
    } else {
      addReward(formData);
    }
    closeModal("modalReward");
  });

  document.getElementById("rewardCostInput").addEventListener("input", e => {
    const cost = Number(e.target.value);
    const estimate = getEffortDaysEstimate(cost);
    document.getElementById("rewardEconomyEstimate").innerHTML = `
      ℹ️ <strong>Earning Effort Estimate:</strong> At typical daily rate, this reward takes <strong>${estimate}</strong> to earn.`;
  });

  // Routine Modal Setup
  document.getElementById("btnAddRoutineItem").addEventListener("click", () => openEditRoutineModal(null));
  document.getElementById("formRoutine").addEventListener("submit", e => {
    e.preventDefault();
    const formData = {
      id: document.getElementById("routineId").value || null,
      time: document.getElementById("routineTimeInput").value,
      title: document.getElementById("routineTitleInput").value,
      description: document.getElementById("routineDescInput").value,
      duration: document.getElementById("routineDurationInput").value,
      points: Number(document.getElementById("routinePointsInput").value),
      parentNotes: document.getElementById("routineNotesInput").value
    };
    createOrUpdateRoutineItem(formData);
    closeModal("modalRoutine");
  });

  // Manual Adjustment Modal Setup
  document.getElementById("formAdjustment").addEventListener("submit", e => {
    e.preventDefault();
    const type = document.getElementById("adjType").value;
    const amount = Number(document.getElementById("adjAmountInput").value);
    const reason = document.getElementById("adjReasonInput").value;
    applyManualAdjustment(amount, reason, type === "bonus");
    closeModal("modalAdjustment");
  });

  // Modal Close buttons
  document.querySelectorAll("[data-close-modal]").forEach(btn => {
    btn.addEventListener("click", e => {
      const modal = e.target.closest(".modal-backdrop");
      if (modal) modal.classList.remove("active");
    });
  });

  // Command Palette & Quick Navigation (Ctrl+K)
  const btnOpenPalette = document.getElementById("btnOpenCommandPalette");
  if (btnOpenPalette) btnOpenPalette.addEventListener("click", openCommandPalette);

  const btnClosePalette = document.getElementById("btnCloseCommandPalette");
  if (btnClosePalette) btnClosePalette.addEventListener("click", closeCommandPalette);

  const cmdInput = document.getElementById("commandPaletteInput");
  if (cmdInput) {
    cmdInput.addEventListener("input", e => renderCommandResults(e.target.value));
  }

  // Keyboard shortcut Ctrl+K / Cmd+K and Esc
  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      const modal = document.getElementById("modalCommandPalette");
      if (modal && modal.classList.contains("active")) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
    } else if (e.key === "Escape") {
      closeCommandPalette();
      document.querySelectorAll(".modal-backdrop.active").forEach(m => m.classList.remove("active"));
    }
  });

  // Theme & Sound Header Controls
  const btnTheme = document.getElementById("btnToggleTheme");
  if (btnTheme) btnTheme.addEventListener("click", toggleTheme);

  const btnSound = document.getElementById("btnToggleSound");
  if (btnSound) btnSound.addEventListener("click", toggleSound);

  // Focus Routine Timer Controls
  const btnOpenTimer = document.getElementById("btnOpenFocusTimer");
  if (btnOpenTimer) btnOpenTimer.addEventListener("click", () => openModal("modalFocusTimer"));

  const btnFocusOfflineTimer = document.getElementById("btnFocusOfflineTimer");
  if (btnFocusOfflineTimer) btnFocusOfflineTimer.addEventListener("click", () => openModal("modalFocusTimer"));

  const focusTaskSelect = document.getElementById("focusTaskSelect");
  if (focusTaskSelect) focusTaskSelect.addEventListener("change", updateFocusTaskPreview);

  const btnTimerToggle = document.getElementById("btnTimerToggle");
  if (btnTimerToggle) btnTimerToggle.addEventListener("click", toggleFocusTimer);

  const btnTimerReset = document.getElementById("btnTimerReset");
  if (btnTimerReset) btnTimerReset.addEventListener("click", resetFocusTimer);

  document.querySelectorAll(".timer-preset-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".timer-preset-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      setTimerMinutes(Number(btn.dataset.minutes || 15));
    });
  });

  // Printable Chore Chart Trigger
  const btnPrint = document.getElementById("btnPrintChoreChart");
  if (btnPrint) btnPrint.addEventListener("click", printChoreChart);

  // Batch Approvals for Parents
  const btnApproveAllT = document.getElementById("btnApproveAllTasks");
  if (btnApproveAllT) btnApproveAllT.addEventListener("click", approveAllPendingTasks);

  const btnApproveAllR = document.getElementById("btnApproveAllRewards");
  if (btnApproveAllR) btnApproveAllR.addEventListener("click", approveAllPendingRewards);

  // Live Quick Search Filtering for Tasks and Rewards
  const respSearch = document.getElementById("respSearchInput");
  if (respSearch) respSearch.addEventListener("input", renderResponsibilities);

  const rewSearch = document.getElementById("rewardSearchInput");
  if (rewSearch) rewSearch.addEventListener("input", renderRewards);

  // Family JSON Backup & Restore
  const btnExport = document.getElementById("btnExportBackup");
  if (btnExport) btnExport.addEventListener("click", exportFamilyBackup);

  const btnImportTrigger = document.getElementById("btnImportBackupTrigger");
  const fileImport = document.getElementById("fileImportBackup");
  if (btnImportTrigger && fileImport) {
    btnImportTrigger.addEventListener("click", () => fileImport.click());
    fileImport.addEventListener("change", e => {
      if (e.target.files && e.target.files[0]) {
        importFamilyBackup(e.target.files[0]);
        e.target.value = "";
      }
    });
  }

  // Mobile Bottom Navigation Bar
  document.querySelectorAll(".bottom-nav-item").forEach(item => {
    item.addEventListener("click", () => {
      switchTab(item.dataset.tab);
    });
  });
}

// Modal Helpers
function openModal(id) {
  document.getElementById(id).classList.add("active");
}
function closeModal(id) {
  document.getElementById(id).classList.remove("active");
}

function openEditChildModal(childId) {
  const form = document.getElementById("formChild");
  form.reset();

  if (childId) {
    const c = appState.data.children.find(item => item.id === childId);
    if (!c) return;
    document.getElementById("modalChildTitle").textContent = `Edit ${c.name}`;
    document.getElementById("childFormId").value = c.id;
    document.getElementById("childNameInput").value = c.name;
    document.getElementById("childAvatarInput").value = c.avatar || "👦";
    document.getElementById("childAgeInput").value = c.age || "";
    document.getElementById("childColorInput").value = c.color || "#4F46E5";
    document.getElementById("childAccountEnabledInput").checked = c.childAccountEnabled !== false;
    const pinEl = document.getElementById("childPinInput");
    if (pinEl) pinEl.value = c.pin || "";
  } else {
    document.getElementById("modalChildTitle").textContent = "Add Child";
    document.getElementById("childFormId").value = "";
    document.getElementById("childAccountEnabledInput").checked = true;
    const pinEl = document.getElementById("childPinInput");
    if (pinEl) pinEl.value = "";
  }

  openModal("modalChild");
}

function openEditRespModal(id) {
  const form = document.getElementById("formResponsibility");
  form.reset();
  document.getElementById("respEconomyWarning").classList.add("hidden");

  if (id) {
    const r = appState.data.responsibilities.find(item => item.id === id);
    if (!r) return;
    document.getElementById("modalRespTitle").textContent = "Edit Responsibility";
    document.getElementById("respId").value = r.id;
    document.getElementById("respTitleInput").value = r.title;
    document.getElementById("respDescInput").value = r.description || "";
    document.getElementById("respPointsInput").value = r.points;
    document.getElementById("respCategoryInput").value = r.category;
    document.getElementById("respFrequencyInput").value = r.frequency;
    document.getElementById("respDeadlineInput").value = r.deadline || "";
    document.getElementById("respParentNotesInput").value = r.parentNotes || "";
    document.getElementById("respApprovalRequiredInput").checked = r.parentApprovalRequired;
  } else {
    document.getElementById("modalRespTitle").textContent = "New Responsibility";
    document.getElementById("respId").value = "";
    document.getElementById("respApprovalRequiredInput").checked = true;
  }

  openModal("modalResponsibility");
}

function openEditRewardModal(id) {
  const form = document.getElementById("formReward");
  form.reset();

  if (id) {
    const r = appState.data.rewards.find(item => item.id === id);
    if (!r) return;
    document.getElementById("modalRewardTitle").textContent = `Edit Reward "${r.name}"`;
    document.getElementById("rewardId").value = r.id;
    document.getElementById("rewardNameInput").value = r.name;
    document.getElementById("rewardIconInput").value = r.icon || "🎁";
    document.getElementById("rewardDescInput").value = r.description || "";
    document.getElementById("rewardCostInput").value = r.cost;
    document.getElementById("rewardCategoryInput").value = r.category || "Entertainment";
    document.getElementById("rewardDailyLimitInput").value = r.dailyLimit || "";
    document.getElementById("rewardWeeklyLimitInput").value = r.weeklyLimit || "";
    document.getElementById("rewardActiveInput").checked = r.active !== false;
  } else {
    document.getElementById("modalRewardTitle").textContent = "New Custom Reward";
    document.getElementById("rewardId").value = "";
    document.getElementById("rewardActiveInput").checked = true;
  }

  openModal("modalReward");
}

function openFamilyChallengeModal() {
  const chal = appState.data.familyChallenge || {};
  document.getElementById("challengeTitleInput").value = chal.title || "Complete 50 responsibilities this week";
  document.getElementById("challengeTargetInput").value = chal.targetCount || 50;
  document.getElementById("challengePeriodInput").value = chal.timePeriod || "This Week";
  document.getElementById("challengeRewardInput").value = chal.rewardDesc || "Family Pizza & Movie Night 🎬🍕";
  openModal("modalChallenge");
}

function openCompetitionHistoryModal() {
  const container = document.getElementById("competitionHistoryList");
  container.innerHTML = "";

  const hist = (appState.data.competition && appState.data.competition.history) || [];
  if (hist.length === 0) {
    container.innerHTML = `<div class="text-muted p-3 text-center">No past competitions on record yet.</div>`;
  } else {
    hist.forEach(h => {
      const item = document.createElement("div");
      item.className = "p-3 bg-light rounded border mb-2";
      
      let scoresList = "";
      if (h.scores) {
        scoresList = h.scores.map(s => `${s.name} — ${s.points} ⭐`).join(" • ");
      }

      item.innerHTML = `
        <div class="d-flex justify-between align-center mb-1">
          <strong class="text-primary">${escapeHtml(h.weekLabel)}</strong>
          <span class="badge badge-success">+${h.bonusAwarded} ⭐ Bonus</span>
        </div>
        <div class="small mb-1">${scoresList}</div>
        <div class="fw-bold" style="color:var(--accent-dark);">🏆 Winner: ${(h.winnerNames || []).join(", ")}</div>`;
      container.appendChild(item);
    });
  }

  openModal("modalCompetitionHistory");
}

function openSpecialEventModal() {
  const ev = appState.data.specialEvent || {};
  document.getElementById("eventTypeInput").value = ev.type || "none";
  document.getElementById("eventNameInput").value = ev.name || "";
  document.getElementById("eventNotesInput").value = ev.note || "";
  openModal("modalSpecialEvent");
}

function openEditRoutineModal(id) {
  const form = document.getElementById("formRoutine");
  form.reset();

  if (id) {
    const r = appState.data.routineItems.find(item => item.id === id);
    if (!r) return;
    document.getElementById("modalRoutineTitle").textContent = "Edit Routine Block";
    document.getElementById("routineId").value = r.id;
    document.getElementById("routineTimeInput").value = r.time;
    document.getElementById("routineTitleInput").value = r.title;
    document.getElementById("routineDescInput").value = r.description || "";
    document.getElementById("routineDurationInput").value = r.duration || "";
    document.getElementById("routinePointsInput").value = r.points || 0;
    document.getElementById("routineNotesInput").value = r.parentNotes || "";
  } else {
    document.getElementById("modalRoutineTitle").textContent = "New Routine Block";
    document.getElementById("routineId").value = "";
  }

  openModal("modalRoutine");
}

function openAdjustmentModal(type) {
  const isBonus = type === "bonus";
  const child = getCurrentChild();

  document.getElementById("adjType").value = type;
  document.getElementById("modalAdjTitle").textContent = isBonus 
    ? `Give Bonus Points to ${child.name} ⭐` 
    : `Deduct Points from ${child.name} ⚠️`;
  document.getElementById("btnSaveAdj").className = isBonus ? "btn btn-success" : "btn btn-warning";
  document.getElementById("btnSaveAdj").textContent = isBonus ? "Award Bonus" : "Apply Deduction";
  document.getElementById("adjAmountInput").value = isBonus ? 15 : 10;
  document.getElementById("adjReasonInput").value = "";
  
  openModal("modalAdjustment");
}

// Toast Notifications
function showToast(message) {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.innerHTML = `<span>ℹ️</span> <div>${escapeHtml(message)}</div>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => {
      if (toast.remove) {
        toast.remove();
      } else if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 300);
  }, 3500);
}

// HTML escape utility
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// ==========================================================================
// 12. SOUND EFFECTS, CONFETTI & DELIGHT FEATURES
// ==========================================================================

let soundEnabled = typeof localStorage !== 'undefined' ? localStorage.getItem("familyflow_sound") !== "false" : true;
let audioCtx = null;

function getAudioContext() {
  if (!audioCtx && typeof window !== 'undefined') {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) audioCtx = new AudioContext();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

function playChime(type = "chime") {
  if (!soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (type === "coin") {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(987.77, now);
      osc.frequency.setValueAtTime(1318.51, now + 0.08);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.35);
    } else if (type === "fanfare") {
      [523.25, 659.25, 783.99, 1046.50].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + idx * 0.1);
        gain.gain.setValueAtTime(0.2, now + idx * 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.1 + 0.4);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.1);
        osc.stop(now + idx * 0.1 + 0.4);
      });
    } else {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.1);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.4);
    }
  } catch (err) {}
}

function toggleSound() {
  soundEnabled = !soundEnabled;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem("familyflow_sound", soundEnabled ? "true" : "false");
  }
  const icon = document.getElementById("soundIcon");
  if (icon) icon.textContent = soundEnabled ? "🔊" : "🔇";
  showToast(soundEnabled ? "Audio chimes enabled 🔊" : "Audio muted 🔇");
}

function triggerConfetti() {
  if (typeof window === 'undefined') return;
  const canvas = document.getElementById("confettiCanvas");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ["#4F46E5", "#10B981", "#F59E0B", "#EC4899", "#06B6D4", "#8B5CF6"];
  const particles = [];
  for (let i = 0; i < 75; i++) {
    particles.push({
      x: canvas.width / 2 + (Math.random() - 0.5) * 200,
      y: canvas.height * 0.45,
      vx: (Math.random() - 0.5) * 14,
      vy: (Math.random() - 1.3) * 14,
      size: Math.random() * 8 + 4,
      color: colors[Math.floor(Math.random() * colors.length)],
      rotation: Math.random() * 360,
      rotSpeed: (Math.random() - 0.5) * 10,
      opacity: 1
    });
  }

  function updateConfetti() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let activeCount = 0;

    particles.forEach(p => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.35;
      p.rotation += p.rotSpeed;
      p.opacity -= 0.012;

      if (p.opacity > 0 && p.y < canvas.height) {
        activeCount++;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rotation * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, p.opacity);
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      }
    });

    if (activeCount > 0) {
      requestAnimationFrame(updateConfetti);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  updateConfetti();
}

// Theme Management
let currentTheme = typeof localStorage !== 'undefined' ? (localStorage.getItem("familyflow_theme") || "light") : "light";

function applyTheme(theme) {
  currentTheme = theme;
  document.body.classList.toggle("theme-dark", theme === "dark");
  const icon = document.getElementById("themeIcon");
  if (icon) icon.textContent = theme === "dark" ? "☀️" : "🌙";
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem("familyflow_theme", theme);
  }
}

function toggleTheme() {
  applyTheme(currentTheme === "dark" ? "light" : "dark");
  showToast(currentTheme === "dark" ? "Dark Mode activated 🌙" : "Light Mode activated ☀️");
}

// Savings Goal Management
function setSavingsGoal(rewardId) {
  const child = getCurrentChild();
  if (!child) return;
  const reward = appState.data.rewards.find(r => r.id === rewardId);
  if (!reward) return;

  child.savingsGoalRewardId = rewardId;
  saveAppState();
  renderAll();
  playChime("coin");
  showToast(`🎯 Goal set for ${child.name}: Saving for "${reward.name}" (${reward.cost} ⭐)!`);
}

function clearSavingsGoal() {
  const child = getCurrentChild();
  if (child) {
    child.savingsGoalRewardId = null;
    saveAppState();
    renderAll();
    showToast("Savings goal cleared.");
  }
}

function renderSavingsGoal() {
  const card = document.getElementById("dashSavingsGoalCard");
  if (!card) return;

  const child = getCurrentChild();
  if (!child || !child.savingsGoalRewardId) {
    card.classList.add("hidden");
    return;
  }

  const reward = appState.data.rewards.find(r => r.id === child.savingsGoalRewardId);
  if (!reward) {
    card.classList.add("hidden");
    return;
  }

  card.classList.remove("hidden");
  const cost = Number(reward.cost) || 1;
  const balance = Math.max(0, child.balance);
  const pct = Math.min(100, Math.round((balance / cost) * 100));
  const diff = cost - balance;

  card.innerHTML = `
    <div class="savings-header">
      <div class="savings-title">
        <span>🎯</span>
        <span>${escapeHtml(child.name)}'s Savings Goal: <strong>${escapeHtml(reward.name)}</strong> ${reward.icon || '🎁'}</span>
      </div>
      <button class="btn btn-secondary btn-sm" onclick="clearSavingsGoal()" style="padding:0.2rem 0.5rem; font-size:0.75rem;">Change</button>
    </div>
    <div class="savings-progress-bar">
      <div class="savings-progress-fill" style="width: ${pct}%;"></div>
    </div>
    <div class="d-flex justify-between align-center small mt-1">
      <span>${balance} / ${cost} ⭐ (${pct}% saved)</span>
      <strong>${diff <= 0 ? '🎉 Ready to Redeem!' : `${diff} ⭐ to go!`}</strong>
    </div>`;
}

// Focus / Routine Timer
let timerInterval = null;
let timerSecondsRemaining = 15 * 60;
let timerIsRunning = false;

function setTimerMinutes(mins) {
  if (timerInterval) clearInterval(timerInterval);
  timerIsRunning = false;
  timerSecondsRemaining = mins * 60;
  updateTimerDisplay();
  const btn = document.getElementById("btnTimerToggle");
  if (btn) btn.textContent = "▶ Start";
}

function updateTimerDisplay() {
  const mins = Math.floor(timerSecondsRemaining / 60);
  const secs = timerSecondsRemaining % 60;
  const str = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const display = document.getElementById("timerClockDisplay");
  if (display) display.textContent = str;
}

function toggleFocusTimer() {
  const btn = document.getElementById("btnTimerToggle");
  if (timerIsRunning) {
    if (timerInterval) clearInterval(timerInterval);
    timerIsRunning = false;
    if (btn) btn.textContent = "▶ Resume";
  } else {
    timerIsRunning = true;
    if (btn) btn.textContent = "⏸ Pause";
    timerInterval = setInterval(() => {
      if (timerSecondsRemaining > 0) {
        timerSecondsRemaining--;
        updateTimerDisplay();
      } else {
        if (timerInterval) clearInterval(timerInterval);
        timerIsRunning = false;
        if (btn) btn.textContent = "▶ Start";
        playChime("fanfare");
        triggerConfetti();
        alert("🎉 Focus session complete! Great dedication!");
      }
    }, 1000);
  }
}

function resetFocusTimer() {
  if (timerInterval) clearInterval(timerInterval);
  timerIsRunning = false;
  timerSecondsRemaining = 15 * 60;
  updateTimerDisplay();
  const btn = document.getElementById("btnTimerToggle");
  if (btn) btn.textContent = "▶ Start";
}

function startDigitalClock() {
  function tick() {
    const display = document.getElementById("clockTimeDisplay");
    if (display) {
      const now = new Date();
      display.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
  }
  tick();
  setInterval(tick, 1000);
}

// Printable Chore Chart (Requirement: easy navigation & offline physical use)
function printChoreChart() {
  window.print();
}

// Parent Batch Approvals
function approveAllPendingTasks() {
  const pending = appState.data.responsibilities.filter(r => r.status === "pending");
  if (pending.length === 0) {
    showToast("No pending tasks to approve.");
    return;
  }
  if (!confirm(`Approve all ${pending.length} pending task(s)?`)) return;

  pending.forEach(t => {
    t.status = "completed";
    recordTransaction(t.title, t.points, "responsibility_reward", t.id, t.childId);
    updateStreak(t.childId);
    checkAchievements(t.childId);
  });

  playChime("fanfare");
  triggerConfetti();
  saveAppState();
  renderAll();
  showToast(`Approved all ${pending.length} tasks! 🎉`);
}

function approveAllPendingRewards() {
  const pending = appState.data.rewardRequests.filter(r => r.status === "pending");
  if (pending.length === 0) {
    showToast("No pending reward requests to approve.");
    return;
  }
  if (!confirm(`Approve all ${pending.length} pending reward request(s)?`)) return;

  pending.forEach(req => {
    req.status = "approved";
    req.processedAt = new Date().toISOString();
    recordTransaction(`Redeemed: ${req.rewardName}`, -Math.abs(req.cost), "reward_purchase", req.id, req.childId);
  });

  playChime("coin");
  saveAppState();
  renderAll();
  showToast(`Approved all ${pending.length} reward requests! 🎁`);
}

// Command Palette (Fast Keyboard Navigation: Ctrl+K)
function openCommandPalette() {
  const modal = document.getElementById("modalCommandPalette");
  const input = document.getElementById("commandPaletteInput");
  if (modal) modal.classList.add("active");
  if (input) {
    input.value = "";
    input.focus();
    renderCommandResults("");
  }
}

function closeCommandPalette() {
  const modal = document.getElementById("modalCommandPalette");
  if (modal) modal.classList.remove("active");
}

function renderCommandResults(query = "") {
  const container = document.getElementById("commandResultsList");
  if (!container) return;
  container.innerHTML = "";

  const q = query.toLowerCase().trim();

  const commands = [
    { type: "Page", icon: "📊", title: "Dashboard", action: () => switchTab("dashboard") },
    { type: "Page", icon: "📋", title: "Responsibilities", action: () => switchTab("responsibilities") },
    { type: "Page", icon: "⏰", title: "Daily Routine", action: () => switchTab("routine") },
    { type: "Page", icon: "🎁", title: "Rewards Catalog", action: () => switchTab("rewards") },
    { type: "Page", icon: "🏆", title: "Profile & Badges", action: () => switchTab("profile") },
    { type: "Page", icon: "📈", title: "Points History", action: () => switchTab("history") },
    { type: "Page", icon: "📉", title: "Statistics & Insights", action: () => switchTab("statistics") },
    { type: "Page", icon: "⚙️", title: "Family Settings", action: () => switchTab("family") },

    { type: "Mode", icon: "👨‍👩‍👧", title: "Switch to Parent Mode", action: () => switchRole("parent") },
    { type: "Mode", icon: "🧒", title: "Switch to Child Mode", action: () => switchRole("child") },

    { type: "Action", icon: "⏱️", title: "Start Focus Timer", action: () => openModal("modalFocusTimer") },
    { type: "Action", icon: "🖨️", title: "Print Chore Chart", action: () => printChoreChart() },
    { type: "Action", icon: "➕", title: "New Responsibility", action: () => openEditRespModal(null) },
    { type: "Action", icon: "➕", title: "New Custom Reward", action: () => openEditRewardModal(null) },
    { type: "Action", icon: "💾", title: "Export Family Backup (.json)", action: () => exportFamilyBackup() },
    { type: "Action", icon: "🌙", title: "Toggle Light / Dark Mode", action: () => toggleTheme() }
  ];

  (appState.data.children || []).forEach(c => {
    commands.push({
      type: "Child",
      icon: c.avatar || "🧒",
      title: `Switch Child: ${c.name} (${c.balance} ⭐)`,
      action: () => switchChild(c.id)
    });
  });

  const filtered = commands.filter(cmd => !q || cmd.title.toLowerCase().includes(q));

  if (filtered.length === 0) {
    container.innerHTML = `<div class="p-3 text-muted text-center">No matching results for "${escapeHtml(query)}"</div>`;
    return;
  }

  filtered.forEach(cmd => {
    const item = document.createElement("div");
    item.className = "command-item";
    item.innerHTML = `
      <div class="command-item-left">
        <span class="command-item-icon">${cmd.icon}</span>
        <div>
          <div class="fw-bold">${escapeHtml(cmd.title)}</div>
        </div>
      </div>
      <span class="command-item-badge">${cmd.type}</span>`;
    item.onclick = () => {
      closeCommandPalette();
      cmd.action();
    };
    container.appendChild(item);
  });
}

// Family Backup & Restore
function exportFamilyBackup() {
  const jsonStr = JSON.stringify(appState.data, null, 2);
  const blob = new Blob([jsonStr], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const dateStr = new Date().toISOString().split("T")[0];
  a.href = url;
  a.download = `familyflow_backup_${dateStr}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Family backup downloaded successfully! 💾");
}

function importFamilyBackup(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      if (!parsed || !parsed.children || !Array.isArray(parsed.children)) {
        alert("Invalid backup file. Expected a FamilyFlow backup JSON file.");
        return;
      }
      appState.data = parsed;
      saveAppState();
      renderAll();
      showToast("Family backup restored successfully! 🎉");
    } catch (err) {
      alert("Error reading backup file: " + err.message);
    }
  };
  reader.readAsText(file);
}

// ==========================================================================
// 13. NEW USER ONBOARDING & REMOTE DEVICE LINKING
// ==========================================================================

let selectedOnboardingFlow = "new_family";
let selectedOnboardingDeviceMode = "same_device";

function showOnboardingStep(stepId) {
  ["onboardingStep1", "formOnboardingNewFamily", "formOnboardingJoinChild", "formOnboardingJoinParent"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("hidden", id !== stepId);
  });
}

function openOnboardingModal(allowClose = true) {
  const closeBtn = document.getElementById("btnCloseOnboarding");
  if (closeBtn) closeBtn.classList.toggle("hidden", !allowClose);
  showOnboardingStep("onboardingStep1");
  openModal("modalOnboarding");
}

function setupOnboardingListeners() {
  // Step 1 path cards
  document.querySelectorAll("[data-flow]").forEach(card => {
    card.addEventListener("click", () => {
      document.querySelectorAll("[data-flow]").forEach(c => c.classList.remove("selected"));
      card.classList.add("selected");
      selectedOnboardingFlow = card.dataset.flow;
    });
  });

  // Device mode cards (Same Device vs Remote Child Accounts)
  document.querySelectorAll("[data-device-mode]").forEach(card => {
    card.addEventListener("click", () => {
      document.querySelectorAll("[data-device-mode]").forEach(c => c.classList.remove("selected"));
      card.classList.add("selected");
      selectedOnboardingDeviceMode = card.dataset.deviceMode;
    });
  });

  const btnNext1 = document.getElementById("btnOnboardingNext1");
  if (btnNext1) {
    btnNext1.addEventListener("click", () => {
      if (selectedOnboardingFlow === "new_family") showOnboardingStep("formOnboardingNewFamily");
      else if (selectedOnboardingFlow === "join_child") showOnboardingStep("formOnboardingJoinChild");
      else if (selectedOnboardingFlow === "join_parent") showOnboardingStep("formOnboardingJoinParent");
    });
  }

  ["btnOnboardBackA", "btnOnboardBackB", "btnOnboardBackC"].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener("click", () => showOnboardingStep("onboardingStep1"));
  });

  // Create New Family Submit
  const formNew = document.getElementById("formOnboardingNewFamily");
  if (formNew) {
    formNew.addEventListener("submit", e => {
      e.preventDefault();
      const familyName = document.getElementById("onboardFamilyName").value.trim() || "Our Family";
      const childName = document.getElementById("onboardChildName").value.trim();
      const childAvatar = document.getElementById("onboardChildAvatar").value;
      const childAge = document.getElementById("onboardChildAge").value;
      const childPin = document.getElementById("onboardChildPin").value.trim();
      const includeStarterRewards = document.getElementById("onboardStarterRewards").checked;
      const enableStreaks = document.getElementById("onboardEnableStreaks").checked;
      const allowDebt = document.getElementById("onboardEnableDebt").checked;

      if (!childName) return;

      appState.remoteLockedChildId = null;
      appState.needsOnboarding = false;
      appState.currentRole = "parent";
      appState.data = createEmptyFamilyState({
        familyName,
        deviceMode: selectedOnboardingDeviceMode,
        includeStarterRewards,
        enableStreaks
      });

      const firstChild = addChild({
        name: childName,
        avatar: childAvatar,
        age: childAge,
        color: "#4F46E5",
        childAccountEnabled: true,
        pin: childPin || null,
        allowDebt,
        maxDebt: allowDebt ? 50 : 0
      });

      appState.selectedChildId = firstChild ? firstChild.id : null;
      saveAppState();
      if (firebaseReady) subscribeToFamilyCloud(appState.data.family.familyCode);
      closeModal("modalOnboarding");
      switchRole("parent");
      playChime("fanfare");
      triggerConfetti();
      showToast(`Welcome, ${familyName}! Family Code: ${appState.data.family.familyCode} 🎉`);
    });
  }

  // Join as Remote Child Submit
  const formChildJoin = document.getElementById("formOnboardingJoinChild");
  if (formChildJoin) {
    formChildJoin.addEventListener("submit", async e => {
      e.preventDefault();
      const code = document.getElementById("joinChildFamilyCode").value.trim().toUpperCase();
      const childName = document.getElementById("joinChildName").value.trim().toLowerCase();
      const pin = document.getElementById("joinChildPin").value.trim();

      try {
        const remoteData = await fetchFamilyFromCloud(code);
        const match = (remoteData.children || []).find(c => c.name.trim().toLowerCase() === childName);
        if (!match) {
          alert(`No child named "${childName}" was found in family ${code}.`);
          return;
        }
        if (match.childAccountEnabled === false) {
          alert(`Child Mode is disabled for ${match.name}. Ask your parent to enable it.`);
          return;
        }
        if (match.pin && match.pin !== pin) {
          alert("Incorrect 4-digit PIN. Please try again.");
          return;
        }

        appState.data = remoteData;
        appState.remoteLockedChildId = match.id;
        appState.selectedChildId = match.id;
        appState.currentRole = "child";
        appState.needsOnboarding = false;

        saveAppState();
        subscribeToFamilyCloud(code);
        closeModal("modalOnboarding");
        switchRole("child");
        playChime("coin");
        showToast(`Connected as ${match.name}! Welcome back ⭐`);
      } catch (err) {
        alert(err.message);
      }
    });
  }

  // Link Existing Parent Family Submit
  const formParentJoin = document.getElementById("formOnboardingJoinParent");
  if (formParentJoin) {
    formParentJoin.addEventListener("submit", async e => {
      e.preventDefault();
      const code = document.getElementById("joinParentFamilyCode").value.trim().toUpperCase();
      try {
        const remoteData = await fetchFamilyFromCloud(code);
        appState.data = remoteData;
        appState.remoteLockedChildId = null;
        appState.currentRole = "parent";
        appState.needsOnboarding = false;
        ensureStateIntegrity();

        saveAppState();
        subscribeToFamilyCloud(code);
        closeModal("modalOnboarding");
        switchRole("parent");
        showToast(`Synced ${appState.data.family.name} from Firebase! ☁️`);
      } catch (err) {
        alert(err.message);
      }
    });
  }
}

// ==========================================================================
// 14. PWA INSTALL SHORTCUT & OFFLINE AUTO-SYNC
// ==========================================================================

let deferredInstallPrompt = null;

function setupPWAAndOfflineSupport() {
  // 1. Register Service Worker for offline viewing
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(err => {
      console.warn("Service worker registration skipped:", err.message);
    });
  }

  // 2. Capture native Add-to-Home-Screen prompt (Android / Chrome / Edge)
  const btnInstall = document.getElementById("btnInstallApp");
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (btnInstall) btnInstall.classList.remove("hidden");
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    showToast("FamilyFlow shortcut added to your home screen! 🎉");
  });

  if (btnInstall) {
    btnInstall.addEventListener("click", async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        if (choice && choice.outcome === "accepted") {
          showToast("Adding FamilyFlow shortcut to your home screen! ⭐");
        }
        return;
      }

      const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
      if (isStandalone) {
        showToast("FamilyFlow is already installed on your home screen! ✅");
        return;
      }

      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
      if (isIOS) {
        alert("To add FamilyFlow to your iPhone/iPad home screen:\n\n1. Tap the Share button (⬆️) in Safari.\n2. Scroll down and tap 'Add to Home Screen'.\n3. Tap 'Add' to save the FamilyFlow icon!");
      } else {
        alert("To add FamilyFlow to your home screen:\n\nOpen your browser menu (⋮) and tap 'Install app' or 'Add to Home screen'.");
      }
    });
  }

  // 3. Auto-sync when internet returns
  window.addEventListener("online", () => {
    const hadPending = localStorage.getItem(PENDING_SYNC_KEY) === "true";
    if (firebaseReady) {
      syncFamilyToCloud();
      if (appState.data.family && appState.data.family.familyCode && !appState.needsOnboarding) {
        subscribeToFamilyCloud(appState.data.family.familyCode);
      }
      if (hadPending) {
        showToast("Internet is back! Your updates were sent to your family automatically ☁️");
      } else {
        showToast("Back online! ☁️");
      }
    } else {
      updateSyncStatusUI("💾 Local Storage", false);
    }
  });

  window.addEventListener("offline", () => {
    updateSyncStatusUI("📡 Offline (Saved)", false);
    showToast("You are offline. Viewing & tasks still work normally!");
  });

  if (isAppOffline()) {
    updateSyncStatusUI("📡 Offline (Saved)", false);
  }
}

// Application startup
document.addEventListener("DOMContentLoaded", () => {
  loadAppState();
  setupEventListeners();
  applyTheme(currentTheme);
  const soundIcon = document.getElementById("soundIcon");
  if (soundIcon) soundIcon.textContent = soundEnabled ? "🔊" : "🔇";
  startDigitalClock();
  initFirebase();
  setupPWAAndOfflineSupport();
  const proofPhotoInput = document.getElementById("proofPhotoInput");
  if (proofPhotoInput) {
    proofPhotoInput.addEventListener("change", e => {
      const file = e.target.files && e.target.files[0];
      if (file && activeProofRespId) {
        const respId = activeProofRespId;
        activeProofRespId = null;
        uploadTaskProof(respId, file);
      }
    });
  }
  switchRole(appState.currentRole);
  if (appState.needsOnboarding) {
    openOnboardingModal(false);
  }
});
