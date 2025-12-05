// App.jsx
import React, { useState } from "react";

export default function App(){
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [resumeFile, setResumeFile] = useState(null);
  const [backendSkills, setBackendSkills] = useState([]);
  const [mcqSessionId, setMcqSessionId] = useState(null);
  const [selectedAnswers, setSelectedAnswers] = useState({}); // { id: selectedIndex }
  const [gradeResult, setGradeResult] = useState(null);

  // upload resume and extract skills (same as before)
  function handleFileChange(e){ setResumeFile(e.target.files[0]); }

  async function uploadResume(){
    if(!resumeFile){ alert("Please select a resume first"); return; }
    const formData = new FormData();
    formData.append("resume", resumeFile);
    try{
      const res = await fetch("http://localhost:5000/extract-skills", { method: "POST", body: formData });
      const data = await res.json();
      if(!res.ok){ console.error(data); alert("Server error: " + (data.error||"")); return; }
      setBackendSkills(data.skills || []);
    }catch(err){ console.error(err); alert("Network error: " + err.message); }
  }

  // generate MCQs (10) using backend
  async function generateMCQs(){
    if(!backendSkills || backendSkills.length===0){ alert("Extract skills first"); return; }
    setLoading(true); setQuestions([]); setMcqSessionId(null); setGradeResult(null); setSelectedAnswers({});
    try{
      const res = await fetch("http://localhost:5000/generate-mcq", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skills: backendSkills })
      });
      const data = await res.json();
      if(!res.ok){ console.error(data); alert("Server error: "+(data.error||data.detail||"")); setLoading(false); return; }
      // data: { sessionId, questions: [ { id, question, options: [] }, ... ] }
      setMcqSessionId(data.sessionId);
      setQuestions(data.questions || []);
    }catch(err){ console.error(err); alert("Network error: "+err.message); }
    finally{ setLoading(false); }
  }

  // update selected answer
  function selectAnswer(qid, optIndex){
    setSelectedAnswers(prev => ({ ...prev, [qid]: optIndex }));
  }

  // submit answers to backend for grading
  async function submitAnswers(){
    if(!mcqSessionId){ alert("No active MCQ session. Generate MCQs first."); return; }
    // build answers array ordered by question id (0..n-1)
    const answers = questions.map(q => {
      const sel = selectedAnswers[q.id];
      return (typeof sel === "number") ? Number(sel) : null;
    });

    setLoading(true);
    try{
      const res = await fetch("http://localhost:5000/grade-answers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: mcqSessionId, answers })
      });
      const data = await res.json();
      if(!res.ok){ console.error(data); alert("Grading error: " + (data.error||data.detail||"")); setLoading(false); return; }
      setGradeResult(data); // { score, total, results: [...] }
    }catch(err){
      console.error(err);
      alert("Network error: " + err.message);
    }finally{ setLoading(false); }
  }

  return (
    <div style={{ maxWidth: 900, margin: "20px auto", fontFamily: "Inter, Arial" }}>
      <h2>AI Interview Assistant — MCQ Mode</h2>

      <div style={{ padding: 16, border: "1px solid #eee", borderRadius: 8 }}>
        <h4>Upload Resume (PDF)</h4>
        <input type="file" accept="application/pdf" onChange={handleFileChange}/>
        <button onClick={uploadResume} style={{ marginLeft: 10 }}>Extract Skills</button>

        {backendSkills.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <strong>Extracted Skills:</strong>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
              {backendSkills.map((s,i)=>(<div key={i} style={{ padding: "6px 10px", background: "#eef", borderRadius: 16 }}>{s}</div>))}
            </div>
          </div>
        )}

        <div style={{ marginTop: 14 }}>
          <button onClick={generateMCQs} disabled={loading || backendSkills.length===0}>
            {loading ? "Generating MCQs..." : "Generate 10 MCQs"}
          </button>
        </div>
      </div>

      {/* MCQ area */}
      {questions.length === 0 ? null : (
        <div style={{ marginTop: 20 }}>
          <h3>Questions</h3>
          {questions.map((q, idx) => (
            <div key={q.id} style={{ padding: 12, border: "1px solid #ddd", borderRadius: 8, marginBottom: 12 }}>
              <div style={{ fontWeight: 600 }}>{idx + 1}. {q.question}</div>
              <div style={{ marginTop: 8 }}>
                {q.options.map((opt, oi) => (
                  <label key={oi} style={{ display: "block", marginBottom: 6, cursor: "pointer" }}>
                    <input
                      type="radio"
                      name={`q-${q.id}`}
                      checked={selectedAnswers[q.id] === oi}
                      onChange={() => selectAnswer(q.id, oi)}
                    />{" "}
                    {opt}
                  </label>
                ))}
              </div>
            </div>
          ))}

          <div style={{ marginTop: 12 }}>
            <button onClick={submitAnswers} disabled={loading}>Submit Answers</button>
          </div>
        </div>
      )}

      {/* Grade result */}
      {gradeResult && (
        <div style={{ marginTop: 20, padding: 12, border: "1px solid #cfc", borderRadius: 8, background: "#f7fff7" }}>
          <h3>Score: {gradeResult.score} / {gradeResult.total}</h3>

          {gradeResult.results.map((r, i) => (
            <div key={i} style={{ marginTop: 8, padding: 8, borderRadius: 6, background: r.isCorrect ? "#ecffec" : "#fff0f0" }}>
              <div style={{ fontWeight: 600 }}>{i+1}. {r.question}</div>
              <div> Your answer: { r.selected === null || r.selected === undefined ? <em>Not answered</em> : r.selected } </div>
              <div> Correct: { r.correct_index } — { r.correct_option } </div>
              <div style={{ marginTop: 6 }}><strong>Explanation:</strong> {r.explanation}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
