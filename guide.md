# FamilyFlow — Firebase & Vercel Publishing Guide

Follow these steps in the **Firebase Console UI** and **Vercel** to enable live multi-device syncing (so parents and children can use separate devices) and publish your app online.

---

## Part 1: Firebase Console UI Setup

### Step 1: Create a Firebase Project
1. Go to the [Firebase Console](https://console.firebase.google.com/).
2. Click **Add project** (or **Create a project**).
3. Enter a project name (for example: `familyflow-app`) and click **Continue**.
4. You can disable Google Analytics (optional) and click **Create project**.
5. Wait a few seconds until it finishes, then click **Continue**.

---

### Step 2: Register Your Web App & Copy `firebaseConfig`
1. On your Firebase project overview page, click the **Web (`</>`)** icon under *"Get started by adding Firebase to your app"*.
2. Enter an App nickname (for example: `FamilyFlow Web`).
3. Leave *"Also set up Firebase Hosting"* **unchecked** (since you are hosting on Vercel).
4. Click **Register app**.
5. You will see a code block containing `const firebaseConfig = { ... };`.
6. Open [`firebase-config.js`](firebase-config.js) in your project folder and replace the placeholder values inside `window.FAMILYFLOW_FIREBASE_CONFIG` with your actual values:

```javascript
window.FAMILYFLOW_FIREBASE_CONFIG = {
  apiKey: "AIzaSy...",
  authDomain: "your-project-id.firebaseapp.com",
  projectId: "your-project-id",
  storageBucket: "your-project-id.appspot.com",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef123456"
};
```

7. Click **Continue to console**.

---

### Step 3: Enable Anonymous Authentication
FamilyFlow uses silent Anonymous Auth so each device gets a verified Firebase session before reading or writing your family's Firestore document.

1. In the left sidebar of Firebase Console, click **Build → Authentication**.
2. Click **Get started**.
3. Under the **Sign-in method** tab, click **Anonymous** (under *Native providers*).
4. Toggle **Enable** to **ON** and click **Save**.

---

### Step 4: Create Cloud Firestore Database
1. In the left sidebar, click **Build → Firestore Database**.
2. Click **Create database**.
3. Choose a **Location** close to you (for example, `asia-south1` or `us-central1`) and click **Next**.
4. Select **Start in production mode** (we will set proper rules next) and click **Create**.

---

### Step 5: Set Firestore Security Rules
1. Inside **Firestore Database**, click the **Rules** tab at the top.
2. Replace the rules with the following so only authenticated app sessions can access `families` documents:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /families/{familyCode} {
      allow read, write: if request.auth != null;
    }
  }
}
```

3. Click **Publish**.

> **Tip:** Later, if you add full Parent Email/Password login, you can tighten these rules further so only `request.auth.uid` belonging to that family can edit settings.

---

## Part 2: Hosting on Vercel

### Option A: Deploy with GitHub (Recommended)
1. Push your project folder (`index.html`, `style.css`, `script.js`, `firebase-config.js`, `favicon.svg`, `vercel.json`) to a GitHub repository.
2. Go to [Vercel Dashboard](https://vercel.com/dashboard) and click **Add New… → Project**.
3. Import your GitHub repository.
4. Leave **Framework Preset** as `Other` (no build command needed; root directory `./`).
5. Click **Deploy**.
6. Your live URL (e.g. `https://familyflow.vercel.app`) will be ready in ~20 seconds!

### Option B: Deploy via Vercel CLI
1. Install Vercel CLI if needed: `npm i -g vercel`
2. Run `vercel` in the project folder and follow the prompts.
3. Run `vercel --prod` to publish to production.

---

## Part 3: How Families Use Multi-Device Sync
1. **Parent Device**: Open your live Vercel URL → choose **Create New Family** → select **Remote Child Accounts** → add your first child (and optionally set a 4-digit Child PIN).
2. Open **Family Settings** to view and copy your **Family Code** (e.g., `FAM-4821`).
3. **Child Device**: Open the same Vercel URL on the child's phone/tablet → choose **Join as Child (Remote)** → enter the **Family Code**, their **Name**, and **PIN**.
4. The child's device locks into **Child Mode** for only their profile, and completed chores / approvals sync in real time via Firestore!
