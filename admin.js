(() => {
  const cfg = window.SMARTATTEND_CONFIG || {};
  const ready = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_URL.includes("YOUR_") && !cfg.SUPABASE_ANON_KEY.includes("YOUR_");
  const $ = id => document.getElementById(id);
  const loginView = $("login-view"), dashboard = $("dashboard-view");
  let db, currentUser, latestLink = "", selectedSession = null, selectedRows = [];

  function feedback(id, text, kind="info") {
    const el = $(id); el.textContent = text; el.className = `feedback ${kind}`; el.classList.remove("hidden");
  }
  function hide(id) { $(id).classList.add("hidden"); }
  function esc(v) { return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  function localDate() {
    const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }
  $("session-date").value = localDate();

  if (!ready) {
    feedback("login-feedback", "Setup required: add your Supabase URL and anon key in config.js, then reload this page.", "error");
    return;
  }
  db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  $("login-form").addEventListener("submit", async e => {
    e.preventDefault(); hide("login-feedback");
    const { data, error } = await db.auth.signInWithPassword({
      email: $("email").value.trim(), password: $("password").value
    });
    if (error) { feedback("login-feedback", error.message, "error"); return; }
    currentUser = data.user;
    await showDashboard();
  });

  $("logout-btn").addEventListener("click", async () => {
    await db.auth.signOut(); location.reload();
  });
  $("refresh-btn").addEventListener("click", loadDashboard);

  // Admin-only approved student roster management.
  function parseCsv(text) {
    const rows = []; let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i], next = text[i + 1];
      if (ch === '"' && quoted && next === '"') { cell += '"'; i++; }
      else if (ch === '"') { quoted = !quoted; }
      else if (ch === ',' && !quoted) { row.push(cell); cell = ""; }
      else if ((ch === '\n' || ch === '\r') && !quoted) {
        if (ch === '\r' && next === '\n') i++;
        row.push(cell); if (row.some(v => v.trim() !== "")) rows.push(row);
        row = []; cell = "";
      } else cell += ch;
    }
    row.push(cell); if (row.some(v => v.trim() !== "")) rows.push(row);
    return rows;
  }
  function normaliseHeader(value) {
    return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  }
  function cleanStudent(name, index) {
    return { full_name: String(name || "").trim().replace(/\s+/g, " "), index_number: String(index || "").trim().toUpperCase() };
  }
  function validateStudent(student) {
    return student.full_name.length >= 2 && student.full_name.length <= 100 &&
      student.index_number.length >= 3 && student.index_number.length <= 40 &&
      /^[A-Z0-9\/-]+$/.test(student.index_number);
  }
  async function saveRoster(students) {
    const unique = new Map();
    students.forEach(s => unique.set(s.index_number, s));
    const rows = [...unique.values()];
    if (!rows.length) throw new Error("No valid student rows were found in the file.");
    const invalid = rows.filter(s => !validateStudent(s));
    if (invalid.length) throw new Error(`${invalid.length} row(s) have missing or invalid names/index numbers. Correct the file and upload again.`);
    const { error } = await db.from("students").upsert(rows, { onConflict: "index_number" });
    if (error) throw error;
    return rows.length;
  }
  $("student-add-form").addEventListener("submit", async e => {
    e.preventDefault(); hide("roster-feedback");
    const student = cleanStudent($("roster-name").value, $("roster-index").value);
    if (!validateStudent(student)) { feedback("roster-feedback", "Enter a valid full name and index number (letters, numbers, / or -).", "error"); return; }
    const { error } = await db.from("students").upsert([student], { onConflict: "index_number" });
    if (error) { feedback("roster-feedback", error.message, "error"); return; }
    $("student-add-form").reset();
    feedback("roster-feedback", "Student added to the approved register. If the index number already existed, its registered name was updated.", "success");
    await loadDashboard();
  });
  $("upload-roster").addEventListener("click", async () => {
    hide("roster-feedback");
    const file = $("roster-file").files[0];
    if (!file) { feedback("roster-feedback", "Choose a CSV file first.", "error"); return; }
    if (!file.name.toLowerCase().endsWith(".csv")) { feedback("roster-feedback", "Please upload a .csv file.", "error"); return; }
    try {
      const parsed = parseCsv(await file.text());
      if (parsed.length < 2) throw new Error("The CSV must contain a header row and at least one student.");
      const headers = parsed[0].map(normaliseHeader);
      const nameCol = headers.findIndex(h => ["full_name", "name", "student_name"].includes(h));
      const indexCol = headers.findIndex(h => ["index_number", "index", "student_id"].includes(h));
      if (nameCol < 0 || indexCol < 0) throw new Error("Required columns not found. Use the headers full_name,index_number.");
      const students = parsed.slice(1).map(r => cleanStudent(r[nameCol], r[indexCol]));
      const count = await saveRoster(students);
      $("roster-file").value = "";
      feedback("roster-feedback", `${count} approved student record(s) uploaded successfully. Duplicate index numbers within the file were combined. Existing index numbers were updated with the uploaded name.`, "success");
      await loadDashboard();
    } catch (err) { feedback("roster-feedback", err.message || "Could not upload the student register.", "error"); }
  });

  async function showDashboard() {
    const { data: profile, error } = await db.from("profiles").select("role").eq("id", currentUser.id).maybeSingle();
    if (error || !profile || profile.role !== "admin") {
      await db.auth.signOut();
      feedback("login-feedback", "This account is not registered as an administrator. Ask the project owner to grant admin access in Supabase.", "error");
      return;
    }
    loginView.classList.add("hidden"); dashboard.classList.remove("hidden");
    $("logout-btn").classList.remove("hidden"); $("admin-email").textContent = currentUser.email || "";
    await loadDashboard();
  }

  async function loadDashboard() {
    const [sessionsRes, studentsRes, attendanceRes] = await Promise.all([
      db.from("attendance_sessions").select("*").order("created_at", {ascending:false}),
      db.from("students").select("id", {count:"exact", head:true}),
      db.from("attendance_records").select("id", {count:"exact", head:true})
    ]);
    if (sessionsRes.error) { console.error(sessionsRes.error); return; }
    const sessions = sessionsRes.data || [];
    $("stat-sessions").textContent = sessions.length;
    $("stat-students").textContent = studentsRes.count ?? "—";
    $("stat-attendance").textContent = attendanceRes.count ?? "—";
    const ids = sessions.map(s => s.id);
    let counts = {};
    if (ids.length) {
      const { data: rows } = await db.from("attendance_records").select("session_id").in("session_id", ids);
      (rows || []).forEach(r => counts[r.session_id] = (counts[r.session_id] || 0) + 1);
    }
    $("sessions-table").innerHTML = sessions.length ? sessions.map(s => {
      const active = s.is_open && new Date(s.expires_at) > new Date();
      return `<tr>
        <td><strong>${esc(s.class_name)}</strong><small>${esc(s.topic || "No topic supplied")}</small></td>
        <td>${esc(s.lecturer_name)}</td><td>${new Date(s.session_date+"T00:00:00").toLocaleDateString()}</td>
        <td><span class="pill ${active ? "pill-green" : "pill-grey"}">${active ? "Open" : "Closed"}</span></td>
        <td>${counts[s.id] || 0}</td>
        <td class="actions-cell"><button class="table-btn" data-view="${s.id}">View</button>${active ? `<button class="table-btn danger-text" data-close="${s.id}">Close</button>` : ""}<button class="table-btn" data-qr="${s.id}">QR</button>${active ? `<button class="table-btn" data-pins="${s.id}">PINs</button>` : ""}</td>
      </tr>`;
    }).join("") : `<tr><td colspan="6" class="empty-cell">No sessions yet. Create your first attendance session above.</td></tr>`;
    $("sessions-table").querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => viewRecords(b.dataset.view, sessions)));
    $("sessions-table").querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => closeSession(b.dataset.close)));
    $("sessions-table").querySelectorAll("[data-qr]").forEach(b => b.addEventListener("click", () => showQrForSession(b.dataset.qr, sessions)));
    $("sessions-table").querySelectorAll("[data-pins]").forEach(b => b.addEventListener("click", () => {
      const session = sessions.find(x => x.id === b.dataset.pins);
      if (session) { selectedSession = session; showPinPanel(session, false); }
    }));
  }

  $("session-form").addEventListener("submit", async e => {
    e.preventDefault();
    hide("create-feedback");

    const submitButton = $("session-form").querySelector('button[type="submit"]');
    const className = $("class-name").value.trim();
    const lecturer = $("lecturer-name").value.trim();
    const date = $("session-date").value;
    const duration = Number($("duration").value);

    if (!className || !lecturer || !date || !Number.isFinite(duration) || duration <= 0) {
      feedback("create-feedback", "Complete the class, lecturer, date and duration fields.", "error");
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = "Creating session…";

    try {
      const token = crypto.randomUUID();
      const expires = new Date(Date.now() + duration * 60000).toISOString();

      const { data, error } = await db.from("attendance_sessions").insert({
        class_name: className,
        lecturer_name: lecturer,
        topic: $("topic").value.trim() || null,
        session_date: date,
        expires_at: expires,
        token,
        created_by: currentUser.id,
        is_open: true
      }).select().single();

      if (error) throw error;

      $("session-form").reset();
      $("session-date").value = localDate();
      $("duration").value = "120";
      selectedSession = data;

      try {
        await renderQr(data);
        feedback("create-feedback", "Lecture session created and QR code generated. Next, open the PIN section and click Generate student PINs.", "success");
      } catch (qrError) {
        console.error("QR generation failed:", qrError);
        $("qr-result").classList.add("hidden");
        $("qr-placeholder").classList.remove("hidden");
        $("qr-placeholder").innerHTML = "<span>!</span><p>The session was created, but the QR code could not be generated. Check your internet connection and reload the dashboard, then use the QR button in the session list.</p>";
        feedback("create-feedback", "The lecture session was saved, but the QR code library could not load. Reload the page and use the QR button beside this session. Details: " + (qrError.message || "QR library unavailable."), "error");
      }

      // Show the PIN section, but wait for the lecturer to click its button.
      await showPinPanel(data, false);
      await loadDashboard();
    } catch (err) {
      console.error("Session creation failed:", err);
      feedback("create-feedback", err.message || "The session could not be created. Check your Supabase connection and try again.", "error");
    } finally {
      submitButton.disabled = false;
      submitButton.innerHTML = 'Generate QR session <span>→</span>';
    }
  });

  async function loadQrLibrary() {
    if (window.QRCode && typeof window.QRCode === "function") return window.QRCode;

    const sources = [
      "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js",
      "https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js"
    ];

    for (const src of sources) {
      try {
        await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = src;
          script.async = true;
          script.onload = resolve;
          script.onerror = () => {
            script.remove();
            reject(new Error("Could not load QR library from " + src));
          };
          document.head.appendChild(script);
        });
        if (window.QRCode && typeof window.QRCode === "function") return window.QRCode;
      } catch (error) {
        console.warn(error.message);
      }
    }

    throw new Error("The QR code library could not be loaded from either source. Check the internet connection, then reload the admin page.");
  }

  async function renderQr(session) {
    selectedSession = session;

    // The site is deployed at the domain root. Always send students to the
    // student homepage, never to the administrator page.
    const studentUrl = new URL("/", window.location.origin);
    studentUrl.searchParams.set("session", session.id);
    studentUrl.searchParams.set("token", session.token);
    latestLink = studentUrl.toString();

    $("qr-placeholder").classList.add("hidden");
    $("qr-result").classList.remove("hidden");
    $("qr-session-title").textContent = `${session.class_name} • ${session.lecturer_name}`;
    $("qr-expiry").textContent = `Valid until ${new Date(session.expires_at).toLocaleString()}`;

    const QRCodeLibrary = await loadQrLibrary();
    const host = $("qr-canvas");
    host.innerHTML = "";

    // qrcodejs uses a constructor, not QRCode.toCanvas().
    new QRCodeLibrary(host, {
      text: latestLink,
      width: 240,
      height: 240,
      colorDark: "#3f2b20",
      colorLight: "#ffffff",
      correctLevel: QRCodeLibrary.CorrectLevel ? QRCodeLibrary.CorrectLevel.M : 1
    });

    if (!host.querySelector("canvas")) {
      throw new Error("The QR library loaded, but it did not create a QR canvas.");
    }
  }
  async function showQrForSession(id, sessions) {
    const s = sessions.find(x => x.id === id);
    if (!s) return;
    if (!s.is_open || new Date(s.expires_at) <= new Date()) {
      feedback("create-feedback", "This session is closed or expired. Its QR code can no longer be used.", "error"); return;
    }
    await renderQr(s);
    $("qr-result").scrollIntoView({behavior:"smooth", block:"center"});
  }
  $("download-qr").addEventListener("click", () => {
    const canvas = $("qr-canvas").querySelector("canvas");
    if (!canvas) {
      feedback("create-feedback", "Generate the QR code before downloading it.", "error");
      return;
    }
    const a = document.createElement("a");
    a.download = "SmartAttend-session-QR.png";
    a.href = canvas.toDataURL("image/png");
    a.click();
  });
  $("copy-link").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(latestLink); $("copy-link").textContent = "Copied!"; setTimeout(() => $("copy-link").textContent = "Copy link", 1600); }
    catch { feedback("create-feedback", "Copy was blocked by the browser. You can download the QR code instead.", "error"); }
  });

  async function showPinPanel(session, generateNow) {
    selectedSession = session;
    $("pin-panel").classList.remove("hidden");
    $("pin-session-title").textContent = `${session.class_name} — ${session.session_date}`;
    $("pins-table").innerHTML = `<tr><td colspan="4" class="empty-cell">Click “Generate student PINs” to create this session's private PIN list.</td></tr>`;
    $("regenerate-pins").textContent = "Generate student PINs";
    hide("pins-feedback");
    $("pin-panel").scrollIntoView({behavior:"smooth", block:"center"});
    if (generateNow) await generateStudentPins(session.id);
  }

  async function generateStudentPins(sessionId) {
    hide("pins-feedback");
    $("regenerate-pins").disabled = true;
    $("regenerate-pins").textContent = "Generating…";
    const { data, error } = await db.rpc("generate_student_pins", { p_session_id: sessionId });
    $("regenerate-pins").disabled = false;
    $("regenerate-pins").textContent = "Generate student PINs";
    if (error) {
      $("pins-table").innerHTML = `<tr><td colspan="4" class="empty-cell">PINs could not be generated.</td></tr>`;
      feedback("pins-feedback", error.message || "Could not generate the student PINs.", "error");
      return;
    }
    const rows = data || [];
    if (!rows.length) {
      feedback("pins-feedback", "There are no approved students in the register. Add students before generating PINs.", "error");
      return;
    }
    $("pins-table").innerHTML = rows.map(r => `<tr><td>${esc(r.full_name)}</td><td>${esc(r.index_number)}</td><td><strong class="pin-code">${esc(r.pin_code)}</strong></td><td>Hand this PIN to this student only</td></tr>`).join("");
    $("regenerate-pins").textContent = "Regenerate PINs";
    feedback("pins-feedback", `${rows.length} unique student PINs generated for this session. Print the list and give each student only their own PIN. These PINs are shown now and are not stored in readable form.`, "success");
  }

  $("regenerate-pins").addEventListener("click", async () => {
    if (!selectedSession) {
      feedback("pins-feedback", "Create or select a lecture session first.", "error");
      return;
    }
    const existingPins = $("pins-table").querySelector(".pin-code");
    if (existingPins && !confirm("Generate a replacement set? Every PIN previously issued for this session will stop working.")) return;
    await generateStudentPins(selectedSession.id);
  });

  $("print-pins").addEventListener("click", () => {
    if (!$("pins-table").querySelector(".pin-code")) {
      feedback("pins-feedback", "Generate the PIN list before printing.", "error"); return;
    }
    document.body.classList.add("print-pins");
    window.print();
    document.body.classList.remove("print-pins");
  });

  async function closeSession(id) {
    if (!confirm("Close this attendance session? Students will no longer be able to check in.")) return;
    const { error } = await db.from("attendance_sessions").update({is_open:false}).eq("id", id);
    if (error) alert(error.message); else await loadDashboard();
  }
  async function viewRecords(id, sessions) {
    const s = sessions.find(x => x.id === id); if (!s) return;
    selectedSession = s;
    $("records-title").textContent = `${s.class_name} — ${s.session_date}`;
    const { data, error } = await db.from("attendance_records")
      .select("created_at, students(full_name,index_number)")
      .eq("session_id", id).order("created_at", {ascending:true});
    if (error) { alert(error.message); return; }
    selectedRows = (data || []).map(r => ({
      name:r.students?.full_name || "", index:r.students?.index_number || "", time:new Date(r.created_at).toLocaleString()
    }));
    $("records-table").innerHTML = selectedRows.length ? selectedRows.map(r =>
      `<tr><td>${esc(r.name)}</td><td>${esc(r.index)}</td><td>${esc(r.time)}</td></tr>`
    ).join("") : `<tr><td colspan="3" class="empty-cell">No attendance records for this session yet.</td></tr>`;
    $("records-section").classList.remove("hidden");
    $("records-section").scrollIntoView({behavior:"smooth", block:"start"});
  }
  $("export-btn").addEventListener("click", () => {
    if (!selectedRows.length) { alert("There are no records to export."); return; }
    const csv = [["Student name","Index number","Time recorded"], ...selectedRows.map(r => [r.name,r.index,r.time])]
      .map(row => row.map(v => `"${String(v).replace(/"/g,'""')}"`).join(",")).join("\r\n");
    const blob = new Blob([csv], {type:"text/csv;charset=utf-8;"});
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = `SmartAttend-${(selectedSession?.class_name || "attendance").replace(/[^a-z0-9]+/gi,"-")}.csv`; a.click();
    URL.revokeObjectURL(url);
  });

  db.auth.getSession().then(async ({data}) => {
    if (data.session) { currentUser = data.session.user; await showDashboard(); }
  });
})();
