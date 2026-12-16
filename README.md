# SmartAttend – QR Student Attendance System (Approved Register Edition)

A responsive QR-based attendance website. The administrator maintains an approved register of students and generates a unique six-digit PIN for every registered student for each lecture session. The lecturer physically hands each student their own PIN in the lecture hall. A student must submit the matching name, index number and personal PIN.

## Features
- Student QR check-in page (`index.html`)
- Administrator login and dashboard (`admin.html`)
- Admin can add one student or upload a CSV student register
- Attendance is rejected if the index number is not on the approved register
- The entered name must match the approved name for that index number
- QR session generation, expiry, download and copy link
- One unique six-digit PIN per registered student per lecture session
- Lecturer-only PIN generation and printable private PIN distribution list
- PINs are stored as one-way bcrypt hashes; readable PINs are returned only at generation time
- A PIN is bound to one student and one session, and is marked used after successful attendance
- Duplicate attendance prevention for each session
- Session closure, attendance register and CSV export
- Supabase SQL schema and security policies

## Important difference from the first version
Students cannot register themselves by entering any index number. The admin must add each student before attendance begins. The public attendance function checks the approved register and the matching one-time PIN; it does not create student records. The old attendance RPC that did not require a PIN is removed by the updated SQL setup.

## 1. Create a Supabase project
1. Create a project at https://supabase.com/.
2. Open **Project Settings → API** (or API Keys).
3. Copy the Project URL and anon/public key.
4. Open `config.js` and replace the two `YOUR_...` placeholders.
5. Never put a Supabase `service_role` key in this website.

## 2. Set up the database
1. In Supabase, open **SQL Editor**.
2. Copy the entire updated `supabase_setup.sql` file into the SQL Editor and run it.
3. This creates the tables, security policies and attendance functions, including individual session PIN verification. If you already ran an earlier version of this project, run this updated script so the old no-PIN attendance function is removed.

## 3. Create the administrator
1. In Supabase, open **Authentication → Users** and create the admin user with email/password.
2. Copy the user's UUID.
3. In SQL Editor, run this statement after replacing the placeholder:

```sql
insert into public.profiles (id, role)
values ('PASTE-ADMIN-USER-UUID-HERE', 'admin')
on conflict (id) do update set role = 'admin';
```

4. The administrator can sign in at `admin.html`. Only an account with the `admin` role can manage the roster.

## 4. Add the approved student list
The ZIP already includes the 25 approved students supplied for this project. When you run `supabase_setup.sql`, those 25 students are inserted into the approved register automatically. The same list is also provided in `student_roster_template.csv` for your records or for a later CSV upload. Keep these two column headings:

- `full_name`
- `index_number`

Save/download the file as CSV (comma-separated values). If you later need to add more students or update the register, sign in to the admin dashboard, find **Approved Student Register**, choose the CSV file and click **Upload CSV register**. You can also add one student at a time. Do not upload an older CSV over a newer register unless you intend to update those entries.

Index numbers are stored in uppercase. They may contain letters, numbers, hyphens or forward slashes. The same index number is unique; uploading it again updates its registered name. Check the list carefully before uploading.

## 5. Deploy on Netlify
1. Extract the ZIP.
2. Upload the contents of the `SmartAttend` folder to a GitHub repository (not the ZIP file itself).
3. In Netlify, import the repository.
4. Build command: leave blank. Publish directory: `.`
5. Ensure the Netlify site's visitor access/project visibility is **Public** so students do not need Netlify accounts.

## 6. Use the system
1. The admin signs in at `/admin.html`.
2. Upload or add the approved student list before taking attendance.
3. Create a lecture session. The system generates one QR code and automatically generates one unique six-digit PIN for every approved student.
4. The lecturer keeps the PIN list private, prints it from the dashboard and physically gives each student only their own PIN in the lecture hall. Display the QR code in the room rather than circulating it in group chats.
6. Students scan the session QR code using their normal phone camera.
7. Each student enters the exact registered name, index number and personal PIN received from the lecturer.
8. The server checks the session, approved identity and PIN. A successful check-in consumes that PIN so it cannot be reused.
9. The admin views attendance records, exports CSV and closes the session when finished.

## Security and limitations
- The approved register prevents arbitrary index numbers from being used, but a name and index number are not proof of who is holding the phone. A student who knows another student's details may still impersonate them. For stronger identity assurance, use authenticated student accounts or an institution-approved identity process.
- QR links can be shared. The physically distributed personal PIN adds a second check, but it cannot mathematically prove presence if a student gives their PIN to someone else. The lecturer should hand PINs directly to students and supervise check-in.
- PINs are shown in readable form only immediately after generation. The database stores only bcrypt hashes. If the PIN list is lost, the admin can generate a replacement set; doing so invalidates every earlier PIN for that session. Distribute replacement PINs directly and securely.
- Keep the admin account secure. Do not share the admin password or Supabase service-role key.
- Use only with appropriate notice and institutional approval. For official/high-stakes attendance, arrange a security review, rate limiting and stronger authentication.
- The project uses Supabase and public CDN libraries, so an internet connection is required.

## Files
- `index.html` – student check-in page
- `admin.html` – administrator dashboard and roster manager
- `styles.css` – page styling
- `config.js` – Supabase project URL and anon key
- `app.js` – student identity, PIN validation and attendance submission
- `admin.js` – admin login, roster import, sessions, QR generation with CDN fallback, manual PIN generation/printing and records
- `supabase_setup.sql` – database schema, policies and functions
- `student_roster_template.csv` – template for the approved student list
