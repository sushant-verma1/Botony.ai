# Botony local website

Run the website and its local services with Docker Desktop:

```sh
docker compose up --build
```

Open http://localhost:4173 and register a local account. The API runs at http://localhost:3000. PostgreSQL data is kept in a Docker volume, and Redis supports the reminder worker. The Compose credentials are for local development only.

The app starts without AI or Cloudinary credentials. Chat and prescription photo uploads show an unavailable message until the corresponding keys are configured. To enable them, set `GEMINI_API_KEY` and/or `GROQ_API_KEY`, plus `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the environment before starting Compose. Photo uploads also require the configured malware scanner or an explicitly configured development environment that allows unscanned uploads. Do not upload real medical information to an unverified development setup.

## Android debug app

The Android project is in `frontend/android`. Install frontend dependencies, run `npm run build` in `frontend`, then run `npx cap sync android`. Open the Android project in Android Studio or run `gradlew.bat assembleDebug` from `frontend/android` on Windows. The debug APK is generated at `frontend/android/app/build/outputs/apk/debug/app-debug.apk`.

The debug build defaults to `http://localhost:3000/api`. For a USB-connected Android device or emulator, run `adb reverse tcp:3000 tcp:3000` while the local API is running. For another backend, set `VITE_API_URL` before building the frontend, then sync again. A physical phone needs a reachable HTTPS API and an appropriate authentication and CORS configuration. The local Compose API is bound to the development machine and is not a phone-accessible deployment.

Install and set up Wispr Flow separately on Android. In chat, use the microphone button to focus the message field, then tap the Wispr Flow Bubble to dictate. The app does not launch Wispr recording automatically. Android can schedule local reminder notifications after permission is granted. The prototype schedules up to seven days ahead and refreshes them when the app opens or returns to the foreground. Exact-alarm permission may be required for timely reminders. Changes made elsewhere are picked up when the app next synchronizes. The complete phone sign-in and prescription flow still needs device testing.

# 🧠 AI Medical Counselor (Prototype)

A safe, AI-powered medical information assistant designed to provide **educational health guidance** with strict safety guardrails.

> ⚠️ **Disclaimer:** This is a prototype and NOT a substitute for professional medical advice, diagnosis, or treatment.

---

## 🚀 Overview

This project is an AI-driven chat application that helps users understand medical symptoms in a **safe and controlled manner**.

Unlike typical AI chat apps, this system includes:

* Emergency detection
* Safety filtering
* Legal disclaimers
* Controlled AI responses

---

## 🎯 Key Features

### 🛑 Safety First

* Emergency symptom detection (e.g., chest pain, breathing issues)
* Severity classification (Critical / Urgent / Normal)
* Immediate redirection for emergencies (no AI response)

### 🤖 AI-Powered Responses

* Uses Gemini API with Groq fallback for generating responses
* Strict system prompt to avoid:

  * Diagnosis
  * Prescriptions
  * Overconfident answers

### 🔐 Authentication & Security

* User authentication (JWT or Clerk)
* Password hashing (bcrypt)
* Rate limiting to prevent abuse
* Secure headers via Helmet

### 💬 Chat System

* Persistent conversations
* Message history storage
* Real-time chat interface

### ⚖️ Legal & Compliance

* Medical disclaimers in every response
* Terms of Service & Privacy Policy
* Age verification (13+)
* Audit logging for all actions

---

## 🏗️ Tech Stack

### Frontend

* React (Vite)
* Tailwind CSS
* React Router
* Axios
* React Hot Toast

### Backend

* Node.js
* Express.js
* JWT Authentication
* bcryptjs
* Joi (validation)
* Helmet, CORS, Rate Limiter
* Winston / Morgan (logging)

### Database

* PostgreSQL (Neon DB)

### AI

* Google Gemini API and Groq fallback

### Deployment

* Railway (backend + frontend)

---

## 🧩 Architecture

```
User → Frontend → Backend → Safety Layer → AI → Database
```

### Important Rule:

* ❌ Frontend NEVER calls AI directly
* ✅ Backend controls all AI interactions

---

## 🧠 Core System Flow

1. User sends message
2. Backend checks for emergency symptoms
3. If critical:

   * Return emergency response
   * Skip AI call
4. If normal:

   * Send to AI with controlled prompt
   * Process response
   * Add disclaimer
5. Store conversation in database
6. Return response to frontend

---

## 📁 Project Structure

```
medical-ai-prototype/
│
├── backend/
│   ├── src/
│   │   ├── routes/
│   │   ├── middleware/
│   │   ├── services/
│   │   ├── utils/
│   │   └── server.js
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── services/
│   │   └── App.jsx
│
├── docs/
├── README.md
```

---

## ⚙️ Installation

### 1. Clone Repository

```
git clone <your-repo-url>
cd medical-ai-prototype
```

---

### 2. Setup Backend

```
cd backend
npm install
```

Create `.env` file:

```
DATABASE_URL=your_database_url
GEMINI_API_KEY=your_api_key
JWT_SECRET=your_secret
PORT=3000
```

Run backend:

```
npm run dev
```

---

### 3. Setup Frontend

```
cd frontend
npm install
npm run dev
```

---

## 🔐 Environment Variables

| Variable          | Description                  |
| ----------------- | ---------------------------- |
| DATABASE_URL      | PostgreSQL connection string |
| GEMINI_API_KEY | Claude API key               |
| JWT_SECRET        | Token secret                 |
| PORT              | Backend port                 |

---

## ⚠️ Safety Considerations

This project includes:

* Input validation
* Emergency detection
* AI response constraints
* No medical prescriptions
* Legal disclaimers

---

## 🚨 Limitations

* Not medically certified
* AI may generate incorrect information
* Requires professional medical verification

---

## 🛣️ Future Improvements

* Doctor consultation integration
* Appointment booking system
* Improved AI fine-tuning
* Multi-language support
* Voice-based interaction

---

## 📜 License

This project is for **educational and prototype purposes only**.

---

## 👨‍💻 Author

Built by: *You*

---

## ⚠️ Final Disclaimer

This system is **NOT a doctor**.

If you experience serious symptoms:
👉 Seek immediate medical attention
👉 Contact emergency services

---
