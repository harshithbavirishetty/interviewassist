// server.js
// PDF skill extraction + local-model question generation + MCQ endpoints
const path = require("path");
const fs = require("fs");
const express = require("express");
const cors = require("cors");
const fileUpload = require("express-fileupload");
const { v4: uuidv4 } = require("uuid");

// ---------- pdf-parse compatibility ----------
let pdfParseModule;
try { pdfParseModule = require("pdf-parse"); } catch (e) { console.warn("[startup] pdf-parse require() failed:", e && e.message ? e.message : e); }
const pdfParseFunc = (typeof pdfParseModule === "function") ? pdfParseModule : (pdfParseModule && typeof pdfParseModule.default === "function") ? pdfParseModule.default : null;
if (!pdfParseFunc) {
  console.warn("[startup] pdf-parse function not found. PDF parsing will fail until pdf-parse is installed.");
}

// ---------- Model config (keep what you already used) ----------
const MODEL_FILENAME = "phi-2.Q4_0.gguf"; // change if needed
const MODEL_PATH = path.join(__dirname, "models", MODEL_FILENAME);

// ---------- LLM init (re-use your existing loader / adapter) ----------
let llm = null;
let LLM_AVAILABLE = false;

// Minimal adaptive init using gpt4all.loadModel if available
async function initLLM() {
  try {
    const gpt = require("gpt4all");
    if (typeof gpt.loadModel === "function" && fs.existsSync(MODEL_PATH)) {
      const modelFolder = path.dirname(MODEL_PATH);
      const model = await gpt.loadModel(MODEL_FILENAME, { modelPath: modelFolder });
      // wrap model into a simple adapter exposing chat(prompt, opts)
      llm = {
        chat: async (prompt, opts = {}) => {
          if (typeof model.createCompletion === "function") {
            const comp = await model.createCompletion(prompt, {
              max_tokens: opts.maxTokens || opts.max_tokens || 600,
              temperature: opts.temperature ?? opts.temp ?? 0.2
            });
            if (typeof comp === "string") return comp;
            if (comp && typeof comp === "object") return comp.completion || comp.text || comp.output || JSON.stringify(comp);
            return String(comp);
          }
          if (typeof model.complete === "function") {
            const out = await model.complete(prompt, { maxTokens: opts.maxTokens || 600, temperature: opts.temperature ?? 0.2 });
            if (typeof out === "string") return out;
            if (out && typeof out === "object") return out.text || out.completion || JSON.stringify(out);
            return String(out);
          }
          if (typeof model === "function") {
            const out = await model(prompt, opts);
            if (typeof out === "string") return out;
            if (out && typeof out === "object") return out.text || out.completion || JSON.stringify(out);
            return String(out);
          }
          throw new Error("Model does not expose suitable interface");
        }
      };
      LLM_AVAILABLE = true;
      console.log("[LLM] Adapter ready — LLM_AVAILABLE = true");
    } else {
      console.warn("[LLM] gpt4all.loadModel unavailable or model file missing; falling back to heuristic generation.");
    }
  } catch (err) {
    console.warn("[LLM] gpt4all init failed:", err && err.message ? err.message : err);
  }
}
initLLM().catch(e => console.warn("[LLM] init err:", e));

// ---------- Express app ----------
const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(fileUpload({ limits: { fileSize: 25 * 1024 * 1024 }, abortOnLimit: true }));

// ---------- Skill keywords ----------
const SKILL_KEYWORDS = [
  "react","javascript","node","node.js","express",
  "mongodb","sql","python","docker","git","api",
  "html","css","aws","rest","redux","typescript","next.js","nestjs"
];

// ---------- Simple heuristic question generator (fallback) ----------
function generateQuestionsFromSkills(skills) {
  const unique = Array.from(new Set((skills || []).map(s => String(s).toLowerCase())));
  const q = [];
  if (unique.includes("react")) {
    q.push({
      question: "Explain the Virtual DOM in React and how it improves rendering performance.",
      difficulty: "easy",
      expected_points: "Virtual DOM, reconciliation, diffing, batching updates."
    });
    q.push({
      question: "How do you manage component state in a large React application? Compare Context API and Redux.",
      difficulty: "medium",
      expected_points: "Local state, lifting up, Context for small state, Redux for predictable global state."
    });
  }
  if (unique.includes("node") || unique.includes("node.js")) {
    q.push({
      question: "Describe Node.js event loop, how it handles concurrency, and how async/await is built on Promises.",
      difficulty: "medium",
      expected_points: "Event loop phases, libuv, callback/microtask queues, non-blocking I/O, promises."
    });
  }
  // generic filler
  const generic = [
    { question: "Explain RESTful APIs and how they differ from RPC-based designs.", difficulty: "easy", expected_points: "REST principles, resources, HTTP verbs." },
    { question: "How do you ensure security in a web application?", difficulty: "medium", expected_points: "Auth, input validation, TLS, rate-limiting." }
  ];
  let i = 0;
  while (q.length < 10) q.push(generic[i++ % generic.length]);
  return q.slice(0,10);
}

// ---------- In-memory MCQ session store ----------
const mcqStore = {}; // { sessionId: { correctIndices: [...], timestamp } }

// ---------- extract-skills endpoint ----------
app.post("/extract-skills", async (req, res) => {
  try {
    if (!req.files || !req.files.resume) return res.status(400).json({ error: "No file uploaded" });
    const file = req.files.resume;
    const buffer = file.data;
    if (!Buffer.isBuffer(buffer)) return res.status(400).json({ error: "Uploaded file not readable as buffer" });
    if (!pdfParseFunc) return res.status(500).json({ error: "pdf-parse not available on server" });

    let pdfData;
    try { pdfData = await pdfParseFunc(buffer); } catch (parseErr) {
      return res.status(500).json({ error: "Failed to parse PDF", detail: parseErr && parseErr.message ? parseErr.message : String(parseErr) });
    }

    const text = (pdfData.text || "").toLowerCase();
    const found = SKILL_KEYWORDS.filter(skill => text.includes(skill)).map(s => s.toLowerCase());
    const unique = [...new Set(found)];
    return res.json({ skills: unique });
  } catch (err) {
    return res.status(500).json({ error: "Unexpected server error", detail: err && err.message ? err.message : String(err) });
  }
});

// ---------- generate-questions endpoint (existing) ----------
app.post("/generate-questions", async (req, res) => {
  try {
    const skills = Array.isArray(req.body.skills) ? req.body.skills : (req.body.skills ? [req.body.skills] : []);
    const normalizedSkills = skills.map(s => String(s).trim()).filter(Boolean);
    // prefer LLM: generate JSON array of 5 Qs (we already have this in your earlier code)
    if (LLM_AVAILABLE && llm) {
      try {
        const prompt = `You are an expert technical interviewer. Generate exactly 5 interview questions for the candidate.
Skills: ${normalizedSkills.join(", ")}

Return ONLY valid JSON — an array of 5 objects like:
[
  { "question": "string", "difficulty": "easy|medium|hard", "expected_points": "string" },
  ...
]
Do NOT add explanations or text outside the JSON. Use concise expected_points.`;
        const raw = await llm.chat(prompt, { maxTokens: 800, temperature: 0.15 });
        const start = raw.indexOf("[");
        const end = raw.lastIndexOf("]") + 1;
        if (start !== -1 && end !== 0) {
          const jsonText = raw.substring(start, end);
          const parsed = JSON.parse(jsonText);
          return res.json({ questions: parsed.slice(0,5) });
        }
      } catch (e) {
        console.warn("[LLM] fallback for generate-questions:", e && e.message ? e.message : e);
      }
    }
    const questions = generateQuestionsFromSkills(normalizedSkills).slice(0,5).map(q => ({
      question: q.question, difficulty: q.difficulty, expected_points: q.expected_points
    }));
    return res.json({ questions });
  } catch (err) {
    return res.status(500).json({ error: "Failed to generate questions", detail: err && err.message ? err.message : String(err) });
  }
});

// ---------- NEW: generate-mcq endpoint (10 MCQs) ----------
app.post("/generate-mcq", async (req, res) => {
  try {
    const skills = Array.isArray(req.body.skills) ? req.body.skills : (req.body.skills ? [req.body.skills] : []);
    const normalizedSkills = skills.map(s => String(s).trim()).filter(Boolean);

    // Prompt instructing strict JSON for MCQs: 10 objects with question, options (array of 4), correct_option_index (0-3), explanation
    const llmPrompt = `
You are an expert technical interviewer and test-writer.
Given the skills: ${normalizedSkills.join(", ")} produce exactly 10 multiple-choice questions (4 options each).
Return ONLY valid JSON — an array of 10 objects. Each object must have:
- "question": string
- "options": array of exactly 4 strings
- "correct_option_index": integer 0..3 (index of the correct option)
- "explanation": short 1-2 sentence explanation of the correct answer

Do NOT include any other fields or extra text.

Example JSON:
[
  { "question":"...", "options":["A","B","C","D"], "correct_option_index":0, "explanation":"..." },
  ...
]
`;

    // Try LLM first
    if (LLM_AVAILABLE && llm) {
      try {
        const raw = await llm.chat(llmPrompt, { maxTokens: 1600, temperature: 0.15 });
        const start = raw.indexOf("[");
        const end = raw.lastIndexOf("]") + 1;
        if (start !== -1 && end !== 0) {
          const jsonText = raw.substring(start, end);
          const parsed = JSON.parse(jsonText);
          if (Array.isArray(parsed) && parsed.length === 10) {
            // Store correct indices server-side and remove them from client response
            const sessionId = uuidv4();
            const correctIndices = parsed.map(p => Number(p.correct_option_index || 0));
            mcqStore[sessionId] = { correctIndices, timestamp: Date.now(), questions: parsed.map(p => ({ question: p.question, options: p.options, explanation: p.explanation })) };
            // Build client-safe payload (omit correct_option_index)
            const clientQuestions = parsed.map((p, idx) => ({
              id: idx, // index inside session
              question: p.question,
              options: p.options
            }));
            return res.json({ sessionId, questions: clientQuestions });
          }
        }
      } catch (e) {
        console.warn("[LLM] generate-mcq failed, falling back:", e && e.message ? e.message : e);
      }
    }

    // Fallback MCQs generator (simple deterministic MCQs)
    const fallbackBase = generateQuestionsFromSkills(normalizedSkills); // returns objects
    // Build 10 MCQs by turning each fallback question into 4-option MCQs
    const fallbackMCQs = [];
    for (let i = 0; fallbackMCQs.length < 10 && i < fallbackBase.length; i++) {
      const base = fallbackBase[i];
      // simple wrong options: append distractors
      const correct = base.question;
      // Create options by modifying the correct answer statement (not great but works fallback)
      const options = [
        `${base.question} (correct approach)`,
        `Wrong option A for ${base.question}`,
        `Wrong option B for ${base.question}`,
        `Wrong option C for ${base.question}`
      ];
      const correct_index = 0;
      fallbackMCQs.push({ question: base.question, options, correct_option_index: correct_index, explanation: base.expected_points || "Key points." });
    }
    // If still less than 10, duplicate with small changes
    while (fallbackMCQs.length < 10) fallbackMCQs.push(JSON.parse(JSON.stringify(fallbackMCQs[fallbackMCQs.length % fallbackMCQs.length])));

    const sessionId = uuidv4();
    mcqStore[sessionId] = { correctIndices: fallbackMCQs.map(p => p.correct_option_index), timestamp: Date.now(), questions: fallbackMCQs.map(p => ({ question: p.question, options: p.options, explanation: p.explanation })) };
    const clientQuestions = fallbackMCQs.map((p, idx) => ({ id: idx, question: p.question, options: p.options }));
    return res.json({ sessionId, questions: clientQuestions });

  } catch (err) {
    return res.status(500).json({ error: "Failed to generate MCQs", detail: err && err.message ? err.message : String(err) });
  }
});

// ---------- NEW: grade-answers endpoint ----------
app.post("/grade-answers", (req, res) => {
  try {
    const { sessionId, answers } = req.body;
    if (!sessionId || !Array.isArray(answers)) return res.status(400).json({ error: "sessionId and answers required" });

    const session = mcqStore[sessionId];
    if (!session) return res.status(404).json({ error: "session not found or expired" });

    const correct = session.correctIndices;
    // answers expected as array of selected indices (numbers). If user skipped, may be null.
    const results = [];
    let score = 0;
    for (let i = 0; i < correct.length; i++) {
      const userSel = (i < answers.length) ? answers[i] : null;
      const isCorrect = (typeof userSel === "number") && userSel === correct[i];
      if (isCorrect) score++;
      // include correct option and explanation to show after grading
      const questionObj = session.questions[i] || {};
      results.push({
        id: i,
        question: questionObj.question || null,
        selected: userSel,
        correct_index: correct[i],
        correct_option: (questionObj.options && questionObj.options[correct[i]]) || null,
        explanation: questionObj.explanation || null,
        isCorrect
      });
    }

    return res.json({ score, total: correct.length, results });
  } catch (err) {
    return res.status(500).json({ error: "Failed to grade answers", detail: err && err.message ? err.message : String(err) });
  }
});

// ---------- simple model-status endpoint ----------
app.get("/model-status", (req, res) => res.json({ llm_available: LLM_AVAILABLE }));

// ---------- start server ----------
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Backend running on http://localhost:${PORT}`));
