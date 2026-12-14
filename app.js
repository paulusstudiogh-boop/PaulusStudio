(() => {
  const cfg = window.SMARTATTEND_CONFIG || {};
  const ready = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_URL.includes("YOUR_") && !cfg.SUPABASE_ANON_KEY.includes("YOUR_");
  const form = document.getElementById("attendance-form");
  const submit = document.getElementById("submit-attendance");
  const feedback = document.getElementById("feedback");
  const label = document.getElementById("session-label");
  const details = document.getElementById("session-details");
  const params = new URLSearchParams(location.search);
  const sessionId = params.get("session");
  const token = params.get("token");
  let session = null;

  function message(el, text, kind="info") {
    el.textContent = text; el.className = `feedback ${kind}`;
  }
  function show(el) { el.classList.remove("hidden"); }

  if (!ready) {
    label.textContent = "Website setup is not complete";
    message(feedback, "The administrator must connect the Supabase project before attendance can be submitted.", "error");
    show(feedback); return;
  }
  if (!sessionId || !token) {
    label.textContent = "Scan a lecturer's QR code to continue";
    message(feedback, "This page needs a valid lecture-session QR link. Scan the QR code displayed by your lecturer.", "info");
    show(feedback); return;
  }

  const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  async function loadSession() {
    const { data, error } = await db.rpc("get_public_attendance_session", {
      p_session_id: sessionId, p_token: token
    });
    if (error || !data || data.length === 0) {
      label.textContent = "Session unavailable";
      message(feedback, "This QR code is invalid, expired or the lecturer has closed the session.", "error");
      show(feedback); return;
    }
    session = data[0];
    label.textContent = "Active lecture session";
    details.innerHTML = `<strong>${escapeHtml(session.class_name)}</strong><span>${escapeHtml(session.lecturer_name)}</span>${session.topic ? `<span>${escapeHtml(session.topic)}</span>` : ""}<span>Closes: ${new Date(session.expires_at).toLocaleString()}</span>`;
    show(details); submit.disabled = false;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!session) return;
    const name = document.getElementById("student-name").value.trim();
    const index = document.getElementById("index-number").value.trim();
    const pin = document.getElementById("student-pin").value.trim();
    if (!name || !index || !/^\d{6}$/.test(pin)) {
      message(feedback, "Enter your registered name, index number and six-digit PIN given to you by the lecturer.", "error");
      show(feedback); return;
    }
    submit.disabled = true; submit.textContent = "Verifying…";
    feedback.classList.add("hidden");
    const { data, error } = await db.rpc("submit_attendance", {
      p_session_id: sessionId, p_token: token,
      p_student_name: name, p_index_number: index, p_pin_code: pin
    });
    submit.innerHTML = 'Submit attendance <span>→</span>';
    submit.disabled = false;
    if (error) {
      message(feedback, error.message || "We could not record your attendance. Please try again.", "error");
      show(feedback); return;
    }
    const result = Array.isArray(data) ? data[0] : data;
    if (result && result.status === "already_recorded") {
      message(feedback, "Attendance has already been recorded for this session. You do not need to submit again.", "success");
    } else {
      message(feedback, "Attendance recorded successfully. Your PIN has now been used.", "success");
      form.reset();
    }
    show(feedback);
  });

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }
  loadSession();
})();
